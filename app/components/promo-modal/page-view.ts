/**
 * Whether the window was already shown in this page view. A page view is the
 * life of the document, so this lives in a module (which a full load resets and
 * a navigation inside the site does not): the window's code comes and goes with
 * the page she is on (it is unmounted on the booking flow and mounted again on
 * the way out of it), and "at most once per page view" must outlive that.
 */
export type PageView = {
  shown(): boolean;
  markShown(): void;
};

export function createPageView(): PageView {
  let shown = false;
  return {
    shown: () => shown,
    markShown: () => {
      shown = true;
    },
  };
}

export const pageView: PageView = createPageView();
