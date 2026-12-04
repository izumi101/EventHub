import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import type { EventImage } from '../models/models';
import { EventService } from './event.service';

const BASE = `${environment.apiUrl}/events/5/images/`;

const photo = { id: 9, position: 0, alt_text: '' } as EventImage;

describe('EventService gallery', () => {
  let service: EventService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(EventService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  it('lists the photos of an event', () => {
    let got: EventImage[] = [];
    service.listEventImages(5).subscribe((images) => (got = images));
    const req = http.expectOne(BASE);
    expect(req.request.method).toBe('GET');
    req.flush([photo]);
    expect(got).toEqual([photo]);
  });

  it('uploads as multipart with the file and the description, and reports progress', () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    const types: HttpEventType[] = [];
    service.uploadEventImage(5, file, 'The stage').subscribe((ev) => types.push(ev.type));
    const req = http.expectOne(BASE);
    expect(req.request.method).toBe('POST');
    expect(req.request.reportProgress).toBe(true);
    const body = req.request.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('image')).toBe(file);
    expect(body.get('alt_text')).toBe('The stage');

    req.event({ type: HttpEventType.UploadProgress, loaded: 1, total: 2 });
    req.flush(photo, { status: 201, statusText: 'Created' });
    expect(types).toContain(HttpEventType.UploadProgress);
    expect(types.at(-1)).toBe(HttpEventType.Response);
  });

  it('sends no alt_text field when there is none', () => {
    service.uploadEventImage(5, new File(['x'], 'a.jpg', { type: 'image/jpeg' })).subscribe();
    const req = http.expectOne(BASE);
    expect((req.request.body as FormData).has('alt_text')).toBe(false);
    req.flush(photo);
  });

  it('patches the metadata of one photo as JSON', () => {
    service.updateEventImage(5, 9, { alt_text: 'New' }).subscribe();
    const req = http.expectOne(`${BASE}9/`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ alt_text: 'New' });
    req.flush(photo);
  });

  it('deletes one photo', () => {
    let done = false;
    service.deleteEventImage(5, 9).subscribe(() => (done = true));
    const req = http.expectOne(`${BASE}9/`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
    expect(done).toBe(true);
  });

  it('sends the full new order', () => {
    service.reorderEventImages(5, [3, 1, 2]).subscribe();
    const req = http.expectOne(`${BASE}reorder/`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ ids: [3, 1, 2] });
    req.flush([photo]);
  });
});
