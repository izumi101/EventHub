import { expect, test } from '@playwright/test';
import {
  bearer,
  createEvent,
  createOrganizer,
  json,
  openSignedIn,
  Schemas,
  Session,
} from './support/api';
import { collectErrors } from './support/ui';

/**
 * The event photo gallery end to end: an organizer adds a photo in the edit
 * form (it is saved at once and becomes the cover), the public event page
 * shows it with its description as the alt text, and removing it empties the
 * gallery again.
 *
 * The event is two years out (like the dashboard spec's), so it never pushes
 * a demo event off the Discover page that other specs read; see
 * docs/TEST_REPORT.md.
 */
const FAR = 800;
const PHOTO = 'e2e/fixtures/gallery-photo.jpg';
const ALT = 'An orange sun over a blue stage';

let organizer: Session;
let event: Schemas['EventList'];

test.beforeAll(async ({ request }) => {
  organizer = (await createOrganizer(request)).session;
  event = await createEvent(request, organizer, { daysAhead: FAR });
});

test('an organizer adds a photo, visitors see it on the event page, then it is removed', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);

  // Edit form: one pick uploads at once, the first photo is the cover.
  await openSignedIn(page, organizer, `/edit-event/${event.id}`);
  await expect(page.getByRole('heading', { name: 'Photos' })).toBeVisible();
  await expect(page.getByText('No photos yet.')).toBeVisible();

  const [uploaded] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes(`/api/v1/events/${event.id}/images/`) && r.request().method() === 'POST',
    ),
    page.getByLabel('Add photos').setInputFiles(PHOTO),
  ]);
  expect(uploaded.status()).toBe(201);
  await expect(page.getByTestId('photo-item')).toHaveCount(1);
  await expect(page.getByTestId('cover-badge')).toHaveText('Cover');
  await expect(page.getByRole('progressbar')).toHaveCount(0);

  // The description is saved when the field loses focus.
  const description = page.getByLabel('Description of photo 1');
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes('/images/')),
    description.fill(ALT).then(() => description.blur()),
  ]);
  expect(saved.status()).toBe(200);

  // Public event page: the photo, with that alt text, really loads.
  await page.goto(`/events/${event.id}`);
  const photo = page.locator('app-event-gallery img');
  await expect(photo).toBeVisible();
  await expect(photo).toHaveAttribute('alt', ALT);
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  expect(await photo.getAttribute('src')).toMatch(
    /\/media\/events\/gallery\/\d+\/[0-9a-f]+\.webp$/,
  );
  // One photo is a plain image, not a carousel.
  await expect(page.getByRole('region', { name: 'Event photos' })).toHaveCount(0);

  // Back in the form: removing the photo is saved at once too.
  await page.goto(`/edit-event/${event.id}`);
  await expect(page.getByTestId('photo-item')).toHaveCount(1);
  const [removed] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/images/')),
    page.getByRole('button', { name: 'Remove photo 1' }).click(),
  ]);
  expect(removed.status()).toBe(204);
  await expect(page.getByTestId('photo-item')).toHaveCount(0);
  await expect(page.getByText('No photos yet.')).toBeVisible();

  const left = await json<Schemas['EventImage'][]>(
    await request.get(`/api/v1/events/${event.id}/images/`, { headers: bearer(organizer) }),
  );
  expect(left).toEqual([]);
  expect(errors).toEqual([]);
});
