// @vitest-environment jsdom
import {act, createElement, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
const state = vi.hoisted(() => ({query: '', verified: true, request: vi.fn(), success: vi.fn(), error: vi.fn()}));
vi.mock('next/navigation', () => ({useSearchParams: () => new URLSearchParams(state.query)}));
vi.mock('@/i18n/navigation', () => ({Link: ({href, children}: {href: string; children: ReactNode}) => createElement('a', {href}, children)}));
vi.mock('@/lib/postgres/session', () => ({usePostgresSession: () => ({isPending: false, data: state.verified ? {user: {emailVerified: true}} : null})}));
vi.mock('@/lib/postgres/client', () => ({request: (...args: unknown[]) => state.request(...args)}));
vi.mock('@tanstack/react-query', () => ({useMutation: ({mutationFn}: {mutationFn: () => Promise<unknown>}) => ({mutateAsync: mutationFn})}));
vi.mock('sonner', () => ({toast: {success: state.success, error: state.error}}));
vi.mock('@/components/ui/button', () => ({Button: ({children, ...props}: {children: ReactNode}) => createElement('button', props, children)}));
import Page from './page';
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();state.query = 'client=word';state.verified = true;
  state.request.mockResolvedValue({code: 'a'.repeat(64)});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');document.body.append(container);root = createRoot(container);
});
afterEach(async () => {await act(async () => root.unmount());container.remove();vi.unstubAllGlobals();});
const render = () => act(async () => root.render(createElement(Page)));
async function click(text: string) {
  const button = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === text);
  expect(button).toBeDefined();await act(async () => button!.click());
}

test('Word connection remains manual even when an extension handoff ID is supplied', async () => {
  state.query = 'client=word&ext=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const sendMessage = vi.fn();vi.stubGlobal('chrome', {runtime: {sendMessage}});
  await render();expect(container.textContent).toContain('Connect SomVerba to Word');
  await click('Connect');
  expect(state.request).toHaveBeenCalledExactlyOnceWith('extension/mint', {extensionId: null});
  expect(sendMessage).not.toHaveBeenCalled();
  expect(container.textContent).toContain('return to the SomVerba panel in Word');
  expect(container.textContent).toContain('expires in five minutes');
  expect(container.querySelector('code')?.textContent).toBe('a'.repeat(64));
});

test('Word sign-in preserves the client choice without forwarding an injected extension ID', async () => {
  state.verified = false;state.query = 'client=word&ext=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  await render();
  const href = container.querySelector('a')!.getAttribute('href')!;
  expect(new URL(href, 'https://app.example').searchParams.get('redirect')).toBe('/extension/connect?client=word');
  expect(state.request).not.toHaveBeenCalled();
});

test('failed clipboard transfer never claims that the Word connection code was copied', async () => {
  const clipboard = {writeText: vi.fn().mockRejectedValue(new Error('denied'))};
  vi.stubGlobal('navigator', {clipboard});
  await render();await click('Connect');await click('Copy');
  expect(clipboard.writeText).toHaveBeenCalledWith('a'.repeat(64));
  expect(state.success).not.toHaveBeenCalled();
  expect(state.error).toHaveBeenCalledWith('Could not copy the code. Select and copy it manually.');
});
