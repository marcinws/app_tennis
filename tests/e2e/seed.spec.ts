// Risk #4 (context/foundation/test-plan.md): after reloading a match in progress the
// screen shows a different score, server or point count than before the reload.
// This is the online variant; the offline variants belong to the E1/E2 specs.
import { expect, test } from "@playwright/test";

test("#4 reloading a match in progress keeps the score and the server", async ({ page }) => {
  // Setup: a uniquely named player and a match where the player serves first.
  const playerName = `E2E Seed ${Date.now()}`;
  await page.goto("/players");
  await page.getByRole("textbox", { name: "Imię nowego zawodnika" }).fill(playerName);
  const added = page.waitForResponse((r) => r.url().endsWith("/api/players") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Dodaj" }).click();
  await added;

  await page.goto("/matches/new");
  await expect(page.getByRole("option", { name: playerName })).toBeAttached();
  await page.getByRole("combobox", { name: "Zawodnik" }).selectOption({ label: playerName });
  await page.getByRole("group", { name: "Pierwszy serwuje" }).getByRole("radio", { name: "Zawodnik" }).check();
  await page.getByRole("button", { name: "Rozpocznij mecz" }).click();

  const recorder = page.getByRole("region", { name: "Zapis meczu" });
  const status = recorder.getByRole("status");
  // Point buttons do nothing until the island hydrates, and a point is not
  // idempotent, so wait for the hydrated status instead of retrying clicks.
  await expect(status).not.toHaveText(/Wczytywanie/);

  // Action: 4 player points win game 1, then the opponent serves and wins a point.
  for (let i = 0; i < 4; i++) {
    await recorder.getByRole("button", { name: `Punkt dla ${playerName}` }).click();
  }
  await recorder.getByRole("button", { name: "Punkt dla przeciwnika" }).click();
  await expect(status).toHaveText("Zapisano");

  // Oracle from tennis rules, not from the app's own scoring code.
  const expectScore = async () => {
    const score = recorder.getByRole("table", { name: "Wynik meczu" });
    await expect(score.getByRole("row", { name: new RegExp(playerName) }).getByRole("cell")).toHaveText(["1", "0"]);
    await expect(score.getByRole("row", { name: /Przeciwnik/ }).getByRole("cell")).toHaveText(["0", "15"]);
    await expect(recorder.getByText("Serwuje: Przeciwnik")).toBeVisible();
  };
  await expectScore();

  await page.reload();
  await expect(status).not.toHaveText(/Wczytywanie/);
  await expectScore();

  // Cleanup: delete the match (asserted). Players have no delete in the app, so
  // the uniquely named player stays in the local test account.
  await page.goto(`${new URL(page.url()).pathname}/summary`);
  await page.getByText("Usuń mecz", { exact: true }).click();
  await page.getByRole("button", { name: "Tak, usuń mecz trwale" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Mecz usunięty" })).toBeVisible();
});
