import { expect, startFlat, test } from './fixtures';

test.use({ skipTour: false });

test('walks all steps with targets in view and stays seen after reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await startFlat(page);

  const card = page.getByTestId('home-tour');
  const ring = page.getByTestId('home-tour-spotlight');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Monthly total');
  await expect(card).toContainText('1 / 3');

  const expectTargetInView = async () => {
    await expect(ring).toBeVisible();
    const box = await ring.boundingBox();
    expect(box).not.toBeNull();
    const viewport = page.viewportSize()!;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  };

  await expectTargetInView();
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card).toContainText('Upcoming charges');
  await expect(card).toContainText('2 / 3');
  await expect(card.getByRole('button', { name: 'Set up categories' })).toBeVisible();
  await expectTargetInView();
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card).toContainText('Add a bill');
  await expect(card).toContainText('3 / 3');
  await expectTargetInView();
  await card.getByRole('button', { name: 'Done' }).click();
  await expect(card).toBeHidden();

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByTestId('home-tour')).toBeHidden();
});

test('fits a small phone and supports back and skip', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await startFlat(page);

  const card = page.getByTestId('home-tour');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card).toContainText('2 / 3');
  await card.getByRole('button', { name: 'Back' }).click();
  await expect(card).toContainText('1 / 3');
  await card.getByRole('button', { name: 'Skip' }).click();
  await expect(card).toBeHidden();
});

test('admin step opens expense categories and ends the tour', async ({ page }) => {
  await startFlat(page);

  const card = page.getByTestId('home-tour');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Next' }).click();
  await card.getByRole('button', { name: 'Set up categories' }).click();
  await expect(page).toHaveURL(/\/categories$/);
  await expect(page.getByRole('heading', { name: 'Categories' })).toBeVisible();
  await expect(page.getByTestId('home-tour')).toBeHidden();
});
