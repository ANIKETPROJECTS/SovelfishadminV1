import path from "node:path";

export function normalizeImageUploadFolder(value) {
  const requested = typeof value === "string" && value.trim() ? value.trim() : "uploads";
  const normalized = requested.replace(/\\/g, "/");
  const mapped = normalized === "fishtokri/products" ? "freshstock/productimages" : normalized;
  const segments = mapped.split("/");

  if (segments.some((segment) => !/^[a-zA-Z0-9_-]+$/.test(segment))) {
    throw new Error("Invalid image upload folder.");
  }
  return segments.join("/");
}

export function resolveImageUploadDirectory(imagesRoot, folder) {
  const root = path.resolve(imagesRoot);
  const destination = path.resolve(root, ...normalizeImageUploadFolder(folder).split("/"));
  if (!destination.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid image upload folder.");
  }
  return destination;
}

export function buildImagePublicPath(folder, filename) {
  const safeFolder = normalizeImageUploadFolder(folder);
  const safeFilename = path.basename(filename);
  if (!safeFilename || safeFilename !== filename) {
    throw new Error("Invalid uploaded image filename.");
  }
  return `/images/${safeFolder}/${safeFilename}`;
}
