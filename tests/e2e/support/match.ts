import { expect, type Page } from "@playwright/test";

export interface StartedMatch {
  matchPath: string;
  playerName: string;
}

// Creates a uniquely named player and a best-of-3 match with advantages where the
// player serves first, through the same forms a user fills in. Ends on the match page.
export async function startMatch(page: Page, label: string): Promise<StartedMatch> {
  const playerName = `E2E ${label} ${Date.now()}`;
  await page.goto("/players");
  await page.getByRole("textbox", { name: "Imię nowego zawodnika" }).fill(playerName);
  const added = page.waitForResponse((r) => r.url().endsWith("/api/players") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Dodaj" }).click();
  await added;

  await page.goto("/matches/new");
  await expect(page.getByRole("option", { name: playerName })).toBeAttached();
  await page.getByRole("combobox", { name: "Zawodnik" }).selectOption({ label: playerName });
  await page.getByRole("radio", { name: "Do 2 wygranych setów, tie-break przy 6:6" }).check();
  await page.getByRole("radio", { name: "Z przewagami" }).check();
  await page.getByRole("group", { name: "Pierwszy serwuje" }).getByRole("radio", { name: "Zawodnik" }).check();
  await page.getByRole("button", { name: "Rozpocznij mecz" }).click();
  await page.waitForURL(/\/matches\/[0-9a-f-]{36}$/);

  return { matchPath: new URL(page.url()).pathname, playerName };
}

// The match recorder island; its status line shows "Wczytywanie…" until it hydrates.
export function recorderOf(page: Page) {
  const recorder = page.getByRole("region", { name: "Zapis meczu" });
  return { recorder, status: recorder.getByRole("status") };
}

export async function waitForHydration(page: Page) {
  await expect(recorderOf(page).status).not.toHaveText(/Wczytywanie/);
}

// Deletes the match through its summary page and asserts the deletion notice.
export async function deleteMatch(page: Page, matchPath: string) {
  await page.goto(`${matchPath}/summary`);
  await page.getByText("Usuń mecz", { exact: true }).click();
  await page.getByRole("button", { name: "Tak, usuń mecz trwale" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Mecz usunięty" })).toBeVisible();
}
