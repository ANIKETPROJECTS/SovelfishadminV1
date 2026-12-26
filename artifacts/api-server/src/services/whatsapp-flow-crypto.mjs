import {
  createDecipheriv,
  createCipheriv,
  privateDecrypt,
  constants,
} from "node:crypto";

function decodeBase64(value, name) {
  const decoded = Buffer.from(String(value ?? ""), "base64");
  if (!decoded.length) throw new Error(`WhatsApp Flow ${name} is invalid.`);
  return decoded;
}

function normalizePrivateKey(value) {
  return String(value ?? "").replace(/\\n/g, "\n").trim();
}

export function decryptWhatsAppFlowRequest(body, privateKeyValue) {
  const privateKey = normalizePrivateKey(privateKeyValue);
  if (!privateKey) throw new Error("WhatsApp Flow private key is not configured.");

  const encryptedKey = decodeBase64(body?.encrypted_aes_key, "AES key");
  const iv = decodeBase64(body?.initial_vector, "initial vector");
  const encryptedData = decodeBase64(body?.encrypted_flow_data, "encrypted payload");
  if (iv.length !== 16 || encryptedData.length < 17) {
    throw new Error("WhatsApp Flow encrypted request has invalid lengths.");
  }

  const aesKey = privateDecrypt(
    {
      key: privateKey,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    encryptedKey,
  );
  if (aesKey.length !== 16) throw new Error("WhatsApp Flow AES key must be 128 bits.");

  const authTag = encryptedData.subarray(encryptedData.length - 16);
  const ciphertext = encryptedData.subarray(0, encryptedData.length - 16);
  const decipher = createDecipheriv("aes-128-gcm", aesKey, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  let data;
  try {
    data = JSON.parse(plaintext.toString("utf8"));
  } catch {
    throw new Error("WhatsApp Flow request is not valid JSON.");
  }
  return { data, aesKey, iv };
}

export function encryptWhatsAppFlowResponse(payload, aesKey, requestIv) {
  if (!Buffer.isBuffer(aesKey) || aesKey.length !== 16 ||
    !Buffer.isBuffer(requestIv) || requestIv.length !== 16) {
    throw new Error("WhatsApp Flow encryption material is invalid.");
  }
  const responseIv = Buffer.from(requestIv.map((byte) => byte ^ 0xff));
  const cipher = createCipheriv("aes-128-gcm", aesKey, responseIv);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(payload), "utf8")),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return ciphertext.toString("base64");
}
