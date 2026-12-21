import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pilot } from "../domain/position-pilot.ts";

// Both local editors change the eight-unit roster. Its old family stats cannot
// put it back on the home page. An explicit owner pick can still show it.
export async function checkEditedBoardOnHome(reader, guest) {
  await reader.goto(guest + "/?rec=manual");
  await reader.getByRole("button", { name: "综合推荐", pressed: true }).waitFor();
  const links = reader.locator(".home-patch-card-link");
  const from = new URL(await links.first().getAttribute("href"), guest).searchParams.get("from");
  assert.match(from, /^\/#guide-card-/);
  const picks = JSON.parse(await readFile(new URL("../data/patch-recommendations.json", import.meta.url), "utf8"));
  const pick = picks.entries.find(row => row.sectionId === pilot.section && row.teamId === pilot.team);
  const board = reader.locator('.home-patch-card-link[data-home-board="' + pilot.team + '"]');
  if (pick?.override !== "include" && pick?.override !== "pin") {
    assert.equal(await board.count(), 0);
    return;
  }
  await board.waitFor();
  return board.locator("xpath=ancestor::article[1]");
}
