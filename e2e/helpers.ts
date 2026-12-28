import type { Page } from '@playwright/test';
export async function signIn(page: Page, id = '9000000001', pin = '4826') { await page.goto('/login'); await page.getByLabel('Phone number or username').fill(id); await page.getByLabel('4 digit PIN').fill(pin); await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL((u) => !u.pathname.startsWith('/login')); }
