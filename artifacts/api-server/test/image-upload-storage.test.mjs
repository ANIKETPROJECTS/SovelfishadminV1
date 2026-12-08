import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  buildImagePublicPath,
  normalizeImageUploadFolder,
  resolveImageUploadDirectory,
} from "../src/services/image-upload-storage.mjs";

test("product uploads use the Fresh Stock Xchange product image folder", () => {
  assert.equal(normalizeImageUploadFolder("freshstock/productimages"), "freshstock/productimages");
  assert.equal(normalizeImageUploadFolder("fishtokri/products"), "freshstock/productimages");
  assert.equal(
    resolveImageUploadDirectory("/srv/freshstock/Images", "freshstock/productimages"),
    path.join("/srv/freshstock/Images", "freshstock", "productimages"),
  );
});

test("upload folders reject traversal and unsafe path characters", () => {
  for (const folder of ["../private", "freshstock/../../private", "freshstock//productimages", "fresh stock"]) {
    assert.throws(() => normalizeImageUploadFolder(folder), /invalid image upload folder/i);
  }
});

test("uploaded image URLs stay as same-site paths and reject filename paths", () => {
  assert.equal(
    buildImagePublicPath("freshstock/productimages", "1720000000000-ab12cd.webp"),
    "/images/freshstock/productimages/1720000000000-ab12cd.webp",
  );
  assert.throws(() => buildImagePublicPath("freshstock/productimages", "../image.jpg"), /invalid uploaded image filename/i);
});
