import { test as base } from '@playwright/test';
export { expect, type Page } from '@playwright/test';
/** Every test fails when a page reports an error, with the address where it happened. */
export const test = base.extend<{ clean: void }>({
  // sign-ins are limited for each address, and the tests sign in far more often than people do
  extraHTTPHeaders: async ({}, use, info) => use({ 'x-real-ip': `test-${info.testId.slice(-12)}-${Date.now()}` }),
  clean: [async ({ context }, use) => { const bad: string[] = []; context.on('weberror', (e) => bad.push(`${e.page()?.url()}: ${e.error().message}`)); await use(); if (bad.length) throw new Error(`Errors on the page:\n${bad.join('\n')}`); }, { auto: true }] });
