// Risks #2 and #4 (context/foundation/test-plan.md): points kept on the phone are lost when
// the tab closes without network, or the reopened match shows the server's state instead of
// the phone's. Scenario E2 from context/changes/testing-e2e-offline-reload/plan.md; modelled
// on tests/e2e/seed.spec.ts. A reload while offline is not tested: the app has no service
// worker by design, so the browser shows its own error page.
import { expect, test, type Page } from "@playwright/test";
import { deleteMatch, recorderOf, startMatch, waitForHydration } from "./support/match";

async function expectScore(page: Page, playerName: string, player: string[], opponent: string[], server: string) {
  const { recorder } = recorderOf(page);
  const score = recorder.getByRole("table", { name: "Wynik meczu" });
  await expect(score.getByRole("row", { name: new RegExp(playerName) }).getByRole("cell")).toHaveText(player);
  await expect(score.getByRole("row", { name: /Przeciwnik/ }).getByRole("cell")).toHaveText(opponent);
  await expect(recorder.getByText(`Serwuje: ${server}`)).toBeVisible();
}

// Oracle from tennis rules: 4 player points win game 1 and pass the serve to the opponent;
// 2 more player points make 30:0 in game 2.
const expectPhoneState = (page: Page, playerName: string) =>
  expectScore(page, playerName, ["1", "30"], ["0", "0"], "Przeciwnik");

test("#2 #4 points kept on the phone survive closing the tab offline and win on reopen", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const { matchPath, playerName } = await startMatch(page, "E2");
  testInfo.annotations.push({ type: "test-data", description: `${playerName} ${matchPath}` });

  // 1. Phone A: offline, 4 + 2 player points; the tab closes without network after step 2's first look.
  await waitForHydration(page);
  await context.setOffline(true);
  const { recorder, status } = recorderOf(page);
  for (let i = 0; i < 6; i++) {
    await recorder.getByRole("button", { name: `Punkt dla ${playerName}` }).click();
  }
  await expect(status).toHaveText("Czeka na sieć — punkty są na telefonie");
  await expectPhoneState(page, playerName);

  // 2. Device B (fresh, online, read only) sees the server without those points, first
  //    while the offline tab is still open, then again after it closed.
  const deviceB = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: testInfo.project.use.storageState,
  });
  const pageB = await deviceB.newPage();
  await pageB.goto(matchPath);
  await waitForHydration(pageB);
  await expectScore(pageB, playerName, ["0", "0"], ["0", "0"], playerName);

  // page.close() returns before the renderer is gone and the offline emulation is already
  // detached, so a pending backoff retry could still reach the server. Unloading the app
  // first (about:blank works offline) stops its timers, as closing a real tab does.
  await page.goto("about:blank");
  await page.close();
  await pageB.goto(matchPath);
  await waitForHydration(pageB);
  await expectScore(pageB, playerName, ["0", "0"], ["0", "0"], playerName);

  // 3. Phone A back online, match reopened: after hydration the phone's copy wins and syncs.
  await context.setOffline(false);
  const reopened = await context.newPage();
  await reopened.goto(matchPath);
  await waitForHydration(reopened);
  await expectPhoneState(reopened, playerName);
  await expect(recorderOf(reopened).status).toHaveText("Zapisano");

  // 4. A reload with network shows the same state.
  await reopened.reload();
  await waitForHydration(reopened);
  await expectPhoneState(reopened, playerName);

  // 5. Device B reopens the match and now sees the same state from the server.
  await pageB.goto(matchPath);
  await waitForHydration(pageB);
  await expectPhoneState(pageB, playerName);

  // Cleanup: delete the match (asserted). Players have no delete in the app, so the
  // uniquely named player stays in the local test account.
  await deleteMatch(pageB, matchPath);
  await deviceB.close();
});
