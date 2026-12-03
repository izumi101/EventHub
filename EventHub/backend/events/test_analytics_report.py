"""The analytics Excel report: `GET /events/{id}/analytics/export/`."""

from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO

from django.utils import timezone
from openpyxl import load_workbook

from events.analytics import TIMELINE_DAYS
from events.analytics_report import LABELS, XLSX_CONTENT_TYPE, analytics_workbook, report_filename
from events.business_time import local_today
from events.models import Affiliate, EventStaff, TicketType
from events.test_organizer_batch_a import BatchABase


def url(event, **params):
    query = '&'.join(f'{k}={v}' for k, v in params.items())
    return f'/api/v1/events/{event.id}/analytics/export/' + (f'?{query}' if query else '')


class ReportBase(BatchABase):
    def build(self):
        """An event with two tiers, an untiered ticket, a promoter, a refund and a check-in."""
        now = timezone.now()
        event = self.ev('Jazz Night', currency='KZT', max_participants=20)
        vip = TicketType.objects.create(event=event, name='VIP', price=Decimal('5000'), quantity=5)
        standard = TicketType.objects.create(event=event, name='Standard', price=Decimal('2000'), quantity=None)
        promoter = Affiliate.objects.create(event=event, name='Radio Shalqar', code='SHALQAR')

        a = self.reg(event, at=now - timedelta(days=2), checked_in=True)
        a.ticket_type = vip
        a.affiliate = promoter
        a.save()
        self.pay_at(a, 5000, now - timedelta(days=2))

        b = self.reg(event, at=now - timedelta(days=1))
        b.ticket_type = standard
        b.save()
        self.pay_at(b, 2000, now - timedelta(days=1), refunded=500)

        self.reg(event, at=now - timedelta(days=1))  # free, no tier
        return event

    def workbook(self, response):
        self.assertEqual(response.status_code, 200, getattr(response, 'data', None))
        return load_workbook(BytesIO(response.content))


class EndpointTests(ReportBase):
    def test_returns_an_xlsx_attachment(self):
        event = self.build()
        self.login()
        response = self.client.get(url(event))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], XLSX_CONTENT_TYPE)
        self.assertEqual(response['Content-Disposition'], 'attachment; filename="Jazz-Night-analytics.xlsx"')
        self.assertEqual(response['Cache-Control'], 'no-store')
        self.assertEqual(self.workbook(response).sheetnames, ['Summary', 'Daily sales', 'Ticket types', 'Promoters'])

    def test_needs_no_second_factor(self):
        # No personal data in the report, unlike the attendee export.
        event = self.build()
        self.client.force_authenticate(self.organizer)
        self.assertEqual(self.client.get(url(event)).status_code, 200)

    def test_co_organizer_may_download_check_in_staff_may_not(self):
        event = self.build()
        co = self.make_user('co')
        door = self.make_user('door')
        EventStaff.objects.create(event=event, user=co, role=EventStaff.ROLE_CO_ORGANIZER)
        EventStaff.objects.create(event=event, user=door, role=EventStaff.ROLE_CHECK_IN)
        self.login(co)
        self.assertEqual(self.client.get(url(event)).status_code, 200)
        self.login(door)
        self.assertIn(self.client.get(url(event)).status_code, (403, 404))

    def test_others_are_refused(self):
        event = self.build()
        self.login(self.attendee)
        self.assertIn(self.client.get(url(event)).status_code, (403, 404))
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(url(event)).status_code, 401)

    def test_unknown_language_is_a_400(self):
        event = self.build()
        self.login()
        response = self.client.get(url(event, lang='de'))
        self.assertEqual(response.status_code, 400)
        self.assertIn('lang', response.data['error'])

    def test_language_labels_the_sheets(self):
        event = self.build()
        self.login()
        for language in ('ru', 'kk'):
            with self.subTest(language=language):
                book = self.workbook(self.client.get(url(event, lang=language)))
                labels = LABELS[language]
                self.assertEqual(
                    book.sheetnames,
                    [
                        labels['sheet_summary'],
                        labels['sheet_daily'],
                        labels['sheet_types'],
                        labels['sheet_promoters'],
                    ],
                )
                self.assertEqual(book.worksheets[0]['A1'].value, labels['report_title'])

    def test_every_language_has_every_label(self):
        self.assertEqual(set(LABELS['ru']), set(LABELS['en']))
        self.assertEqual(set(LABELS['kk']), set(LABELS['en']))

    def test_non_ascii_title_gets_an_rfc_5987_filename(self):
        event = self.ev('Концерт 2026', currency='KZT')
        self.login()
        response = self.client.get(url(event))
        self.assertEqual(response.status_code, 200)
        self.assertIn("filename*=utf-8''", response['Content-Disposition'])
        self.assertEqual(report_filename(event), 'Концерт-2026-analytics.xlsx')

    def test_title_of_symbols_only_still_names_the_file(self):
        event = self.ev('***')
        self.assertEqual(report_filename(event), 'event-analytics.xlsx')


class ContentTests(ReportBase):
    """The file holds the numbers of `GET /events/{id}/analytics/`."""

    def setUp(self):
        super().setUp()
        self.event = self.build()
        self.login()
        self.analytics = self.client.get(f'/api/v1/events/{self.event.id}/analytics/').data
        self.book = self.workbook(self.client.get(url(self.event)))

    @staticmethod
    def column(ws, letter, first, last):
        return [ws[f'{letter}{r}'].value for r in range(first, last + 1)]

    def test_summary_matches_the_kpis(self):
        ws = self.book['Summary']
        values = {ws.cell(row=r, column=1).value: ws.cell(row=r, column=2).value for r in range(1, ws.max_row + 1)}
        kpis = self.analytics['kpis']
        self.assertEqual(values['Event'], 'Jazz Night')
        self.assertEqual(values['Currency'], 'KZT')
        self.assertEqual(values['Net revenue'], kpis['net_revenue'])
        self.assertEqual(values['Net revenue'], 6500)
        self.assertEqual(values['Refunded'], 500)
        self.assertEqual(values['Tickets sold'], kpis['tickets_sold'])
        self.assertAlmostEqual(values['Sold through'], kpis['sold_through_pct'] / 100)
        self.assertAlmostEqual(values['Check-in rate'], kpis['checkin_rate_pct'] / 100)
        self.assertEqual(values['Time zone'], 'Asia/Almaty')

    def test_daily_sheet_has_every_day_and_a_live_chart(self):
        ws = self.book['Daily sales']
        last = TIMELINE_DAYS + 1
        self.assertEqual(ws['A2'].value.date(), date.fromisoformat(self.analytics['timeline'][0]['date']))
        self.assertEqual(ws[f'A{last}'].value.date(), local_today())
        self.assertEqual(self.column(ws, 'B', 2, last), [d['tickets'] for d in self.analytics['timeline']])
        self.assertEqual(self.column(ws, 'C', 2, last), [d['revenue'] for d in self.analytics['timeline']])
        self.assertEqual(ws[f'B{last + 1}'].value, f'=SUM(B2:B{last})')
        self.assertEqual(ws['C1'].value, 'Net revenue (KZT)')
        self.assertEqual(len(ws._charts), 1)

    def test_ticket_types_sheet(self):
        ws = self.book['Ticket types']
        rows = {ws[f'A{r}'].value: r for r in range(2, ws.max_row)}
        self.assertEqual(set(rows), {'VIP', 'Standard', 'General'})
        vip = rows['VIP']
        self.assertEqual((ws[f'B{vip}'].value, ws[f'C{vip}'].value), (1, 5000))
        self.assertEqual((ws[f'D{vip}'].value, ws[f'E{vip}'].value), (5, 4))
        self.assertEqual(ws[f'D{rows["Standard"]}'].value, 'Unlimited')
        self.assertEqual(len(ws._charts), 1)

    def test_promoters_sheet(self):
        ws = self.book['Promoters']
        self.assertEqual((ws['A2'].value, ws['B2'].value, ws['C2'].value), ('Radio Shalqar', 1, 5000))
        self.assertEqual(len(ws._charts), 1)


class EdgeTests(ReportBase):
    def test_event_without_sales_has_no_charts_to_break(self):
        event = self.ev('Empty')
        book = load_workbook(BytesIO(analytics_workbook(event)))
        self.assertEqual(book['Ticket types']['A2'].value, LABELS['en']['no_sales'])
        self.assertEqual(book['Promoters']['A2'].value, LABELS['en']['no_promoters'])
        self.assertEqual(len(book['Ticket types']._charts), 0)
        # The daily sheet always has its 30 days (all zero) and its chart.
        self.assertEqual(len(book['Daily sales']._charts), 1)

    def test_formula_injection_in_names_is_neutralised(self):
        event = self.ev('=cmd|calc', location='+danger')
        tier = TicketType.objects.create(event=event, name='=HYPERLINK("http://x","y")', price=Decimal('10'))
        registration = self.reg(event)
        registration.ticket_type = tier
        registration.affiliate = Affiliate.objects.create(event=event, name='@evil', code='EVIL')
        registration.save()
        self.pay(registration, 10)
        book = load_workbook(BytesIO(analytics_workbook(event)))
        summary = book['Summary']
        self.assertEqual(summary['B3'].value, "'=cmd|calc")
        self.assertEqual(summary['B5'].value, "'+danger")
        self.assertTrue(book['Ticket types']['A2'].value.startswith("'="))
        self.assertEqual(book['Promoters']['A2'].value, "'@evil")

    def test_pseudo_tiers_are_translated(self):
        event = self.ev(currency='KZT')
        self.reg(event)  # no tier → "General"
        book = load_workbook(BytesIO(analytics_workbook(event, 'ru')))
        self.assertEqual(book[LABELS['ru']['sheet_types']]['A2'].value, 'Общий')

    def test_unsupported_language_raises(self):
        with self.assertRaises(ValueError):
            analytics_workbook(self.ev(), 'de')
