import test from "node:test";
import assert from "node:assert/strict";
import {
  constants,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import {
  decryptWhatsAppFlowRequest,
  encryptWhatsAppFlowResponse,
} from "../src/services/whatsapp-flow-crypto.mjs";

function createEncryptedRequest(payload, publicKey) {
  const aesKey = randomBytes(16);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-128-gcm", aesKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(payload), "utf8")),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const encryptedKey = publicEncrypt({
    key: publicKey,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha256",
  }, aesKey);
  return {
    body: {
      encrypted_aes_key: encryptedKey.toString("base64"),
      initial_vector: iv.toString("base64"),
      encrypted_flow_data: encrypted.toString("base64"),
    },
    aesKey,
    iv,
  };
}

test("WhatsApp Flow endpoint decrypts authenticated requests and encrypts responses", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const request = createEncryptedRequest({
    version: "3.0",
    action: "INIT",
    flow_token: "test-flow-token",
    data: {},
  }, publicKey);

  const decrypted = decryptWhatsAppFlowRequest(request.body, privateKey);
  assert.deepEqual(decrypted.data, {
    version: "3.0",
    action: "INIT",
    flow_token: "test-flow-token",
    data: {},
  });

  const response = { screen: "ORDER_ITEM", data: { flow_token: "test-flow-token" } };
  const encryptedResponse = encryptWhatsAppFlowResponse(response, decrypted.aesKey, decrypted.iv);
  const responseIv = Buffer.from(request.iv.map((byte) => byte ^ 0xff));
  const responseBuffer = Buffer.from(encryptedResponse, "base64");
  const decipher = createDecipheriv("aes-128-gcm", request.aesKey, responseIv);
  decipher.setAuthTag(responseBuffer.subarray(responseBuffer.length - 16));
  const responsePlaintext = Buffer.concat([
    decipher.update(responseBuffer.subarray(0, responseBuffer.length - 16)),
    decipher.final(),
  ]);
  assert.deepEqual(JSON.parse(responsePlaintext.toString("utf8")), response);
});

test("WhatsApp Flow endpoint rejects a modified encrypted payload", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const request = createEncryptedRequest({ action: "INIT", flow_token: "token", data: {} }, publicKey);
  const encrypted = Buffer.from(request.body.encrypted_flow_data, "base64");
  encrypted[0] ^= 0xff;
  request.body.encrypted_flow_data = encrypted.toString("base64");
  assert.throws(() => decryptWhatsAppFlowRequest(request.body, privateKey));
});
