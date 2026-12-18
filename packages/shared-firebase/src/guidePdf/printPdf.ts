import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer, { type Browser, type LaunchOptions } from 'puppeteer-core';
import { errorMessage } from '../util/errorMessage';

/** A guide with many inlined photos can take longer than Puppeteer's 30 s default. */
const PRINT_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * The installed Google Chrome, or the browser at `CHROME_PATH`. puppeteer-core
 * never downloads one. The page is our own HTML, and Chrome's sandbox does not
 * start on GitHub's Ubuntu runners, so it is turned off.
 */
function launchOptions(): LaunchOptions {
  const executablePath = process.env.CHROME_PATH?.trim();
  return {
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    // Printing is one protocol call, and this limit applies before `page.pdf`'s own timeout.
    protocolTimeout: PRINT_TIMEOUT_MS,
  };
}

async function launchChrome(): Promise<Browser> {
  try {
    return await puppeteer.launch(launchOptions());
  } catch (error) {
    throw new Error(
      `Could not start Chrome to print the PDF guide. Install Google Chrome or set CHROME_PATH. ${errorMessage(error)}`,
    );
  }
}

/** Turns an HTML document into PDF bytes. */
export type PrintPdf = (html: string) => Promise<Uint8Array>;

/**
 * Prints the HTML on A4 pages with Chrome. The HTML goes through a temporary
 * file rather than `setContent`, because a guide with inlined photos can be
 * tens of megabytes.
 */
export async function printPdf(html: string): Promise<Uint8Array> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'guide-pdf-'));
  try {
    const htmlPath = path.join(dir, 'guide.html');
    await writeFile(htmlPath, html, 'utf8');
    const browser = await launchChrome();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(PRINT_TIMEOUT_MS);
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load', timeout: PRINT_TIMEOUT_MS });
      return await page.pdf({ format: 'A4', printBackground: true, timeout: PRINT_TIMEOUT_MS });
    } finally {
      await browser.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
