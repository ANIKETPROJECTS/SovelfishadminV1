const TARGET_UPLOAD_SIZE = 850 * 1024;
const MAX_IMAGE_DIMENSION = 2048;
const COMPRESSIBLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function canvasToWebp(
  bitmap: ImageBitmap,
  maxDimension: number,
  quality: number,
): Promise<Blob> {
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Your browser could not process this image."));
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("Your browser could not process this image.")),
      "image/webp",
      quality,
    );
  });
}

async function prepareImageForUpload(file: File): Promise<File> {
  if (file.size <= TARGET_UPLOAD_SIZE) return file;
  if (!COMPRESSIBLE_IMAGE_TYPES.has(file.type)) {
    throw new Error("This image is too large to upload. Use a JPG, PNG, or WebP image.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image could not be processed. Try saving it as JPG, PNG, or WebP.");
  }

  try {
    for (const maxDimension of [MAX_IMAGE_DIMENSION, 1600, 1280, 1024]) {
      for (const quality of [0.84, 0.74, 0.64, 0.54]) {
        const blob = await canvasToWebp(bitmap, maxDimension, quality);
        if (blob.size <= TARGET_UPLOAD_SIZE) {
          const name = file.name.replace(/\.[^.]+$/, "") || "image";
          return new File([blob], `${name}.webp`, {
            type: "image/webp",
            lastModified: file.lastModified,
          });
        }
      }
    }
  } finally {
    bitmap.close();
  }

  throw new Error("This image could not be reduced enough to upload. Try a smaller image.");
}

function getAuthToken(): string {
  return localStorage.getItem("fishtokri_token") || "";
}

export async function uploadImageFile(file: File, folder: string): Promise<string> {
  const preparedFile = await prepareImageForUpload(file);
  const formData = new FormData();
  formData.append("image", preparedFile);

  const base = import.meta.env.BASE_URL?.replace(/\/$/, "") || "";
  const response = await fetch(`${base}/api/upload?folder=${encodeURIComponent(folder)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getAuthToken()}` },
    body: formData,
  });
  const body = await response.text();
  let data: { url?: string; message?: string } = {};
  try {
    data = JSON.parse(body);
  } catch {
    // Reverse proxies can return an HTML error page for request-size failures.
  }

  if (!response.ok) {
    const message = response.status === 413
      ? "The server rejected this image as too large. Try a smaller image or ask the server administrator to raise its upload limit."
      : data.message || `Image upload failed (${response.status}).`;
    throw new Error(message);
  }

  if (typeof data.url !== "string" || !data.url.trim()) {
    throw new Error("The server did not return an image URL.");
  }

  // Keep uploaded images on the admin site's HTTPS origin, even if an older
  // server response still contains the VPS's plain-HTTP address.
  try {
    const imageUrl = new URL(data.url, window.location.origin);
    if (imageUrl.pathname.startsWith("/images/")) {
      return `${imageUrl.pathname}${imageUrl.search}`;
    }
  } catch {
    // Report the invalid URL below.
  }
  throw new Error("The server returned an invalid image URL.");
}
