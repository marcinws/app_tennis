// Risk #2 (context/foundation/test-plan.md): points recorded without network are lost
// or duplicated when the network comes back. Scenario E1 from
// context/changes/testing-e2e-offline-reload/plan.md; modelled on tests/e2e/seed.spec.ts.
import { expect, test, type Page } from "@playwright/test";
import { deleteMatch, recorderOf, startMatch, waitForHydration } from "./support/match";

// Oracle from tennis rules, not from the app's scoring code: 4 player points win game 1,
// the serve passes to the opponent, who then wins the first point of game 2.
async function expectGameOneWonOpponentServing(page: Page, playerName: string) {
  const { recorder } = recorderOf(page);
  const score = recorder.getByRole("table", { name: "Wynik meczu" });
  await expect(score.getByRole("row", { name: new RegExp(playerName) }).getByRole("cell")).toHaveText(["1", "0"]);
  await expect(score.getByRole("row", { name: /Przeciwnik/ }).getByRole("cell")).toHaveText(["0", "15"]);
  await expect(recorder.getByText("Serwuje: Przeciwnik")).toBeVisible();
}

test("#2 points recorded offline reach the server exactly once when the network returns", async ({
  page,
  context,
  browser,
}, testInfo) => {
  // Fake clock that still flows; paused later so only the `online` event can trigger the sync.
  await page.clock.install();
  const { matchPath, playerName } = await startMatch(page, "E1");
  testInfo.annotations.push({ type: "test-data", description: `${playerName} ${matchPath}` });
  const { recorder, status } = recorderOf(page);
  const localKey = `match-log:${matchPath.split("/").pop()}`;

  // 1. Open the match and wait for the hydrated recorder.
  await waitForHydration(page);

  // 2. Go offline, then 4 player points and 1 opponent point.
  await context.setOffline(true);
  for (let i = 0; i < 4; i++) {
    await recorder.getByRole("button", { name: `Punkt dla ${playerName}` }).click();
  }
  await recorder.getByRole("button", { name: "Punkt dla przeciwnika" }).click();

  // 3. The phone keeps the points and says it waits for the network.
  await expect(status).toHaveText("Czeka na sieć — punkty są na telefonie");
  await expectGameOneWonOpponentServing(page, playerName);
  expect(await page.evaluate((key) => localStorage.getItem(key), localKey)).not.toBeNull();

  // Stop page timers: the backoff retry can no longer sync, only the `online` event can.
  const pageNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(pageNow + 1_000);

  // 4. Back online: the log reaches the server and the phone drops its copy.
  await context.setOffline(false);
  await expect(status).toHaveText("Zapisano");
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), localKey)).toBeNull();

  // 5. A fresh device (same account, no local copy) sees exactly the same score and server.
  const fresh = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: testInfo.project.use.storageState,
  });
  const freshPage = await fresh.newPage();
  await freshPage.goto(matchPath);
  await waitForHydration(freshPage);
  await expectGameOneWonOpponentServing(freshPage, playerName);

  // Cleanup: delete the match from the fresh device (asserted). Players have no delete
  // in the app, so the uniquely named player stays in the local test account.
  await deleteMatch(freshPage, matchPath);
  await fresh.close();
});
