import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  p.on("pageerror", console.error);
  await p.goto("http://127.0.0.1:3140");
  await expect(p.getByText("No music yet")).toBeVisible();
  const buffer = Buffer.alloc(160044);
  buffer.write("RIFF");
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  await p
    .locator("input[type=file]")
    .setInputFiles({ name: "Sample.wav", mimeType: "audio/wav", buffer });
  await expect(p.locator(".row")).toHaveCount(1);
  await p.getByText("Play all").click();
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime > 1,
    null,
    { timeout: 5000 },
  );
  await p.getByTitle("Pause").click();
  await p.reload();
  await expect(p.locator("footer .song")).toContainText("Sample");
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime >= 1,
    null,
    { timeout: 5000 },
  );
  await p.getByRole("button", { name: "Expand player" }).click();
  await expect(p.locator(".full")).toBeVisible();
  await expect(p.locator("#contents .queue-drag-row")).toHaveCount(1);
  await p.getByRole("button", { name: "Minimize player" }).click();
  await p.setViewportSize({ width: 375, height: 750 });
  await p.locator("footer .song").click();
  await expect(p.locator(".full")).toBeVisible();
  console.log("Playback, restore, queue and mobile view passed");
} finally {
  await browser.close();
}
