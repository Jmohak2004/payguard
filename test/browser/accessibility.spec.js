import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const section of ['workspace','sellers','activity']) {
  test('accessible names, structure and contrast in ' + section, async ({ page }) => {
    await page.goto('./app/#' + section);
    await expect(page.locator('#' + section)).toBeVisible();
    const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
    expect(result.violations.map(v => ({ rule: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
  });
}
