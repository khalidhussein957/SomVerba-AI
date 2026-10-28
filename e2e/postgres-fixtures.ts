import {test as base, type Browser, type BrowserContextOptions} from '@playwright/test';
import {clientHeaders} from './client-identity';
export {expect,type Page} from '@playwright/test';
export {clientHeaders} from './client-identity';

export const test=base.extend({
  extraHTTPHeaders: async ({},provideHeaders)=>{await provideHeaders(clientHeaders());},
});

export function newClientContext(browser:Browser, options:BrowserContextOptions={}) {
  return browser.newContext({...options,extraHTTPHeaders:clientHeaders(options.extraHTTPHeaders)});
}
