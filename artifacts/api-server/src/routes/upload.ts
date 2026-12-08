import { Router, type IRouter } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { requireAuth } from "../middlewares/auth.js";
import {
  buildImagePublicPath,
  normalizeImageUploadFolder,
  resolveImageUploadDirectory,
} from "../services/image-upload-storage.mjs";

const router: IRouter = Router();
router.use(requireAuth as any);

/**
 * Images are stored at <project-root>/Images/<folder>/<timestamp>-<random>.<ext>
 * and served statically at /images/<folder>/... by app.ts
 */
const storage = multer.diskStorage({
  destination(req, _file, cb) {
    try {
      const folder = normalizeImageUploadFolder(req.query.folder);
      const dest = resolveImageUploadDirectory(path.join(process.cwd(), "Images"), folder);
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (error) {
      cb(error as Error, "");
    }
  },
  filename(_req, file, cb) {
    const extensions: Record<string, string> = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp",
      "image/gif": ".gif",
      "image/svg+xml": ".svg",
      "image/avif": ".avif",
      "image/bmp": ".bmp",
    };
    const ext = extensions[file.mimetype] || path.extname(file.originalname).toLowerCase() || ".img";
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

router.post("/", (req, res, next) => {
  upload.single("image")(req, res, (error) => {
    if (!error) {
      next();
      return;
    }
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? "FileTooLarge" : "UploadValidationError",
      message: tooLarge
        ? "Image exceeds the 25 MB upload limit."
        : error.message || "The image could not be uploaded.",
    });
  });
}, (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "ValidationError", message: "No image file provided" });
      return;
    }

    const folder = normalizeImageUploadFolder(req.query.folder);
    const url = buildImagePublicPath(folder, req.file.filename);

    req.log.info({ url, size: req.file.size }, "Image saved to local storage");
    res.json({ url });
  } catch (err: any) {
    req.log.error({ err }, "Failed to save image");
    res.status(500).json({ error: "UploadError", message: err.message || "Failed to save image" });
  }
});

export default router;
