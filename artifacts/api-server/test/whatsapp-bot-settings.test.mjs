import test from "node:test";
import assert from "node:assert/strict";
import {
  readWhatsAppBotEnabled,
  runIfWhatsAppBotEnabled,
  writeWhatsAppBotEnabled,
} from "../src/services/whatsapp-bot-settings.mjs";

function fakeSettingsCollection(initial = null) {
  let document = initial;
  return {
    findOne: async (query) => {
      assert.deepEqual(query, { _id: "order_bot" });
      return document;
    },
    updateOne: async (query, update, options) => {
      assert.deepEqual(query, { _id: "order_bot" });
      assert.equal(options.upsert, true);
      document = { _id: "order_bot", ...update.$set };
    },
  };
}

test("WhatsApp order bot defaults to enabled until an admin changes the setting", async () => {
  assert.equal(await readWhatsAppBotEnabled(fakeSettingsCollection()), true);
});

test("WhatsApp order bot setting persists both off and on states", async () => {
  const settings = fakeSettingsCollection();

  assert.equal(await writeWhatsAppBotEnabled(settings, false), false);
  assert.equal(await readWhatsAppBotEnabled(settings), false);
  assert.equal(await writeWhatsAppBotEnabled(settings, true), true);
  assert.equal(await readWhatsAppBotEnabled(settings), true);
});

test("WhatsApp order bot setting rejects non-boolean values", async () => {
  await assert.rejects(writeWhatsAppBotEnabled(fakeSettingsCollection(), "off"), /must be a boolean/);
});

test("bot replies are skipped when the persisted setting is off", async () => {
  let sends = 0;
  const settings = fakeSettingsCollection({ _id: "order_bot", enabled: false });

  assert.equal(await runIfWhatsAppBotEnabled(settings, async () => { sends++; }), false);
  assert.equal(sends, 0);
  await writeWhatsAppBotEnabled(settings, true);
  assert.equal(await runIfWhatsAppBotEnabled(settings, async () => { sends++; }), true);
  assert.equal(sends, 1);
});

test("automated reply attempts stay blocked while the bot is off", async () => {
  let sends = 0;
  const settings = fakeSettingsCollection({ _id: "order_bot", enabled: false });
  const sendAutomatedReply = () => runIfWhatsAppBotEnabled(settings, async () => { sends++; });

  assert.equal(await sendAutomatedReply(), false);
  assert.equal(await sendAutomatedReply(), false);
  assert.equal(sends, 0);
});
