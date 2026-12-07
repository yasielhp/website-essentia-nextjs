/**
 * The Método Essentia: the centre's own method, which lives on the page of its
 * treatment (the Integrative Lymphatic Drainage) and has a block on the home
 * page that leads there.
 *
 * Pure data and no imports, so the server, the browser and the tests can all
 * read it.
 */

/**
 * The id of the treatment the method is: its entry in `manualTherapyTreatments`
 * and the last part of its address. This is the one treatment whose page has a
 * composition of its own (`MethodTreatmentView`); every other treatment keeps
 * the common view.
 */
export const METHOD_TREATMENT_ID = "drenaje-linfatico";

/**
 * Where the method's treatment is, in the site's English paths (the proxy
 * serves the Spanish ones, `/es/bienestar/terapias-manuales/…`): the home
 * block's button, and the menu's «Método Essentia» entry, lead here.
 */
export const METHOD_TREATMENT_HREF = `/wellness/manual-therapies/${METHOD_TREATMENT_ID}`;

/**
 * The method's own video, on Vimeo, for the slot of the home block.
 *
 * There is no video yet (2026-12-07), so this is `null` and the block shows
 * the photo below. To put it up, set it to the video's number, which is the
 * one in its Vimeo address (`https://vimeo.com/<number>`). A video that is not
 * public needs its «hash» too: write it as `"<number>?h=<hash>"`, the part
 * after `h=` in the address Vimeo gives for sharing it. Anything that is not
 * one of those two shapes is read as no video, never put into a page.
 *
 * Nothing of Vimeo loads with the page: the photo is drawn with a play button
 * and the player is added only when somebody presses it (`MethodVideo`), the
 * same as the home's video, which also waits for a first scroll.
 */
export const METHOD_VIDEO_VIMEO_ID: string | null = null;

/**
 * The photo of the slot while there is no video, and the poster of the video
 * afterwards. One of the centre's own, already in `public/`: the drainage
 * treatment's landscape card.
 */
export const METHOD_VIDEO_POSTER =
  "/images/wellness/treatments/cards/drenaje-linfatico-1200x675.webp";
