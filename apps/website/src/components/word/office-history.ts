type BrowserHistory = {
  pushState: History["pushState"] | null;
  replaceState: History["replaceState"] | null;
};

/** Office.js disables History APIs; preserve Next's current wrapped methods. */
export function preserveOfficeHistory(history: BrowserHistory) {
  const {pushState, replaceState} = history;
  return () => {
    if (typeof history.pushState !== "function" && pushState) history.pushState = pushState;
    if (typeof history.replaceState !== "function" && replaceState) history.replaceState = replaceState;
  };
}
