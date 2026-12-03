"""Sales analytics of one event as an Excel workbook (docs/ORGANIZER_DASHBOARD.md,
"Analytics report").

The workbook holds the same numbers as `GET /events/{id}/analytics/` (it is
built from `event_analytics`, so the page and the file never disagree):

- Summary: the event and the headline figures;
- Daily sales: tickets and net revenue per business-time-zone day for the last
  30 days, with a native Excel chart (tickets as columns, revenue as a line on
  a second axis);
- Ticket types: sold, revenue, quantity and stock per tier, with a revenue
  share pie;
- Promoters: sales attributed to affiliates, with a bar chart.

Charts are Excel chart objects, not pictures: they stay live when the
organizer edits or filters the sheets. Labels come in English, Russian or
Kazakh. No personal data is written, so the report needs no 2FA step-up
(unlike the attendee export).
"""

# ruff: noqa: RUF001 - the labels are real Russian and Kazakh text

from datetime import date
from io import BytesIO

from django.utils import timezone

from .analytics import TIMELINE_DAYS, event_analytics
from .business_time import business_tz
from .exports import _safe

XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
LANGUAGES = ('en', 'ru', 'kk')
DEFAULT_LANGUAGE = 'en'

# Fills and fonts of the attendee export, so the two files look alike.
_HEADER_FILL = '6366F1'
_MONEY = '#,##0.00'
_COUNT = '#,##0'
_PERCENT = '0.0%'
_DATE = 'yyyy-mm-dd'
_DATETIME = 'yyyy-mm-dd hh:mm'
# Rows `event_analytics` adds itself: tickets without a tier, and group bookings.
_PSEUDO_TIERS = ('General', 'Group booking')
# Chart colours: the brand's ember and pine, then the seat-zone hues of the UI.
_BRAND = 'E8643A'
_SUPPORT = '2B6B5E'
_SERIES = (_BRAND, _SUPPORT, '2A62A8', '6D45B8', 'B8761F', '9CA3AF')
_GRID = 'E5E7EB'

LABELS = {
    'en': {
        'sheet_summary': 'Summary',
        'sheet_daily': 'Daily sales',
        'sheet_types': 'Ticket types',
        'sheet_promoters': 'Promoters',
        'report_title': 'Sales report',
        'event': 'Event',
        'event_date': 'Event date',
        'location': 'Location',
        'currency': 'Currency',
        'generated_at': 'Generated at',
        'time_zone': 'Time zone',
        'metric': 'Metric',
        'value': 'Value',
        'net_revenue': 'Net revenue',
        'gross_revenue': 'Gross revenue',
        'refunded': 'Refunded',
        'tickets_sold': 'Tickets sold',
        'paid_orders': 'Paid orders',
        'avg_order_value': 'Average order',
        'capacity': 'Capacity',
        'sold_through': 'Sold through',
        'checked_in': 'Checked in',
        'checkin_rate': 'Check-in rate',
        'pending': 'Awaiting payment',
        'group_bookings': 'Group bookings',
        'group_seats': 'Seats in group bookings',
        'date': 'Date',
        'tickets': 'Tickets',
        'revenue': 'Net revenue ({currency})',
        'total': 'Total',
        'daily_chart': 'Sales over the last {days} days',
        'ticket_type': 'Ticket type',
        'sold': 'Sold',
        'quantity': 'Quantity',
        'remaining': 'Remaining',
        'unlimited': 'Unlimited',
        'types_chart': 'Revenue by ticket type',
        'promoter': 'Promoter',
        'promoters_chart': 'Revenue by promoter',
        'no_sales': 'No sales yet.',
        'no_promoters': 'No sales attributed to promoters.',
        'General': 'General',
        'Group booking': 'Group booking',
    },
    'ru': {
        'sheet_summary': 'Сводка',
        'sheet_daily': 'Продажи по дням',
        'sheet_types': 'Типы билетов',
        'sheet_promoters': 'Промоутеры',
        'report_title': 'Отчёт о продажах',
        'event': 'Событие',
        'event_date': 'Дата события',
        'location': 'Место',
        'currency': 'Валюта',
        'generated_at': 'Сформирован',
        'time_zone': 'Часовой пояс',
        'metric': 'Показатель',
        'value': 'Значение',
        'net_revenue': 'Чистая выручка',
        'gross_revenue': 'Валовая выручка',
        'refunded': 'Возвращено',
        'tickets_sold': 'Продано билетов',
        'paid_orders': 'Оплаченных заказов',
        'avg_order_value': 'Средний заказ',
        'capacity': 'Вместимость',
        'sold_through': 'Заполняемость',
        'checked_in': 'Прошли на вход',
        'checkin_rate': 'Доля прошедших',
        'pending': 'Ожидают оплаты',
        'group_bookings': 'Групповых бронирований',
        'group_seats': 'Мест в групповых бронированиях',
        'date': 'Дата',
        'tickets': 'Билеты',
        'revenue': 'Чистая выручка ({currency})',
        'total': 'Итого',
        'daily_chart': 'Продажи за последние {days} дней',
        'ticket_type': 'Тип билета',
        'sold': 'Продано',
        'quantity': 'Всего',
        'remaining': 'Осталось',
        'unlimited': 'Без ограничений',
        'types_chart': 'Выручка по типам билетов',
        'promoter': 'Промоутер',
        'promoters_chart': 'Выручка по промоутерам',
        'no_sales': 'Продаж пока нет.',
        'no_promoters': 'Продаж через промоутеров нет.',
        'General': 'Общий',
        'Group booking': 'Групповое бронирование',
    },
    'kk': {
        'sheet_summary': 'Жиынтық',
        'sheet_daily': 'Күндік сатылым',
        'sheet_types': 'Билет түрлері',
        'sheet_promoters': 'Промоутерлер',
        'report_title': 'Сатылым есебі',
        'event': 'Іс-шара',
        'event_date': 'Іс-шара күні',
        'location': 'Орны',
        'currency': 'Валюта',
        'generated_at': 'Жасалған уақыты',
        'time_zone': 'Уақыт белдеуі',
        'metric': 'Көрсеткіш',
        'value': 'Мәні',
        'net_revenue': 'Таза түсім',
        'gross_revenue': 'Жалпы түсім',
        'refunded': 'Қайтарылды',
        'tickets_sold': 'Сатылған билеттер',
        'paid_orders': 'Төленген тапсырыстар',
        'avg_order_value': 'Орташа тапсырыс',
        'capacity': 'Сыйымдылық',
        'sold_through': 'Толымдылық',
        'checked_in': 'Кіргендер',
        'checkin_rate': 'Кіргендер үлесі',
        'pending': 'Төлемді күтуде',
        'group_bookings': 'Топтық брондаулар',
        'group_seats': 'Топтық брондаудағы орындар',
        'date': 'Күні',
        'tickets': 'Билеттер',
        'revenue': 'Таза түсім ({currency})',
        'total': 'Барлығы',
        'daily_chart': 'Соңғы {days} күндегі сатылым',
        'ticket_type': 'Билет түрі',
        'sold': 'Сатылды',
        'quantity': 'Барлығы',
        'remaining': 'Қалды',
        'unlimited': 'Шектеусіз',
        'types_chart': 'Билет түрлері бойынша түсім',
        'promoter': 'Промоутер',
        'promoters_chart': 'Промоутерлер бойынша түсім',
        'no_sales': 'Әзірге сатылым жоқ.',
        'no_promoters': 'Промоутерлер арқылы сатылым жоқ.',
        'General': 'Жалпы',
        'Group booking': 'Топтық брондау',
    },
}


def report_filename(event) -> str:
    """`<title>-analytics.xlsx`, the title reduced to letters, digits and dashes."""
    safe_title = ''.join(c if c.isalnum() else '-' for c in event.title)[:40].strip('-') or 'event'
    return f'{safe_title}-analytics.xlsx'


def analytics_workbook(event, language: str = DEFAULT_LANGUAGE, now=None) -> bytes:
    """The analytics report of `event` as .xlsx bytes, labelled in `language`."""
    from openpyxl import Workbook

    if language not in LABELS:
        raise ValueError(f'Unsupported report language: {language}')
    labels = LABELS[language]
    data = event_analytics(event)
    currency = data['currency']
    tz = business_tz()

    wb = Workbook()
    _summary_sheet(wb.active, event, data, labels, tz, now or timezone.now())
    _daily_sheet(wb.create_sheet(), data, labels, currency)
    _types_sheet(wb.create_sheet(), data, labels, currency)
    _promoters_sheet(wb.create_sheet(), data, labels, currency)

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ── Sheets ──


def _summary_sheet(ws, event, data, labels, tz, now):
    from openpyxl.styles import Font

    ws.title = labels['sheet_summary']
    ws['A1'] = labels['report_title']
    ws['A1'].font = Font(bold=True, size=14)

    # Event facts: naive local datetimes, so Excel shows the business-zone clock.
    facts = [
        (labels['event'], _safe(event.title), None),
        (labels['event_date'], _local(event.date, tz), _DATETIME),
        (labels['location'], _safe(event.location), None),
        (labels['currency'], data['currency'], None),
        (labels['generated_at'], _local(now, tz), _DATETIME),
        (labels['time_zone'], str(tz), None),
    ]
    row = 3
    for label, value, number_format in facts:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        cell = ws.cell(row=row, column=2, value=value)
        if number_format:
            cell.number_format = number_format
        row += 1

    k = data['kpis']
    currency = data['currency']
    metrics = [
        (labels['net_revenue'], k['net_revenue'], _MONEY, currency),
        (labels['gross_revenue'], k['gross_revenue'], _MONEY, currency),
        (labels['refunded'], k['refunded'], _MONEY, currency),
        (labels['tickets_sold'], k['tickets_sold'], _COUNT, None),
        (labels['paid_orders'], k['paid_orders'], _COUNT, None),
        (labels['avg_order_value'], k['avg_order_value'], _MONEY, currency),
        (labels['capacity'], k['capacity'], _COUNT, None),
        # Percent cells hold fractions, so Excel can compute with them.
        (labels['sold_through'], k['sold_through_pct'] / 100, _PERCENT, None),
        (labels['checked_in'], k['checked_in'], _COUNT, None),
        (labels['checkin_rate'], k['checkin_rate_pct'] / 100, _PERCENT, None),
        (labels['pending'], k['pending'], _COUNT, None),
        (labels['group_bookings'], k['group_bookings'], _COUNT, None),
        (labels['group_seats'], k['group_seats'], _COUNT, None),
    ]
    header_row = row + 1
    _header(ws, header_row, [labels['metric'], labels['value'], labels['currency']])
    for offset, (label, value, number_format, unit) in enumerate(metrics, start=1):
        r = header_row + offset
        ws.cell(row=r, column=1, value=label)
        ws.cell(row=r, column=2, value=value).number_format = number_format
        if unit:
            ws.cell(row=r, column=3, value=unit)
    _widths(ws, [34, 26, 10])


def _daily_sheet(ws, data, labels, currency):
    from openpyxl.chart import BarChart, LineChart, Reference

    ws.title = labels['sheet_daily']
    revenue_header = labels['revenue'].format(currency=currency)
    _header(ws, 1, [labels['date'], labels['tickets'], revenue_header])
    timeline = data['timeline']
    for i, day in enumerate(timeline, start=2):
        ws.cell(row=i, column=1, value=date.fromisoformat(day['date'])).number_format = _DATE
        ws.cell(row=i, column=2, value=day['tickets']).number_format = _COUNT
        ws.cell(row=i, column=3, value=day['revenue']).number_format = _MONEY
    last = len(timeline) + 1
    total_row = last + 1
    _total_row(ws, total_row, labels['total'], [(2, _COUNT), (3, _MONEY)], first=2, last=last)
    _widths(ws, [14, 12, 24])
    ws.freeze_panes = 'A2'

    # Tickets as columns, revenue as a straight-segment line on the right-hand axis
    # (a smoothed line would dip below zero between days).
    bars = BarChart()
    bars.type = 'col'
    bars.gapWidth = 60
    bars.title = labels['daily_chart'].format(days=TIMELINE_DAYS)
    bars.y_axis.title = labels['tickets']
    bars.y_axis.number_format = _COUNT
    bars.y_axis.majorGridlines.spPr = _line_props(_GRID)
    bars.add_data(Reference(ws, min_col=2, min_row=1, max_row=last), titles_from_data=True)
    bars.set_categories(Reference(ws, min_col=1, min_row=2, max_row=last))
    bars.x_axis.number_format = 'mmm d'
    _fill(bars.series[0], _BRAND)

    line = LineChart()
    line.add_data(Reference(ws, min_col=3, min_row=1, max_row=last), titles_from_data=True)
    line.y_axis.axId = 200
    line.y_axis.crosses = 'max'
    line.y_axis.majorGridlines = None
    line.y_axis.number_format = '#,##0'
    revenue = line.series[0]
    revenue.smooth = False
    revenue.marker.symbol = 'none'
    revenue.graphicalProperties.line.solidFill = _SUPPORT
    revenue.graphicalProperties.line.width = 28575  # 2.25 pt
    bars += line

    _show_axes(bars, line)
    # Neither the title nor the legend may overlay the plot: Excel then makes
    # room for both instead of drawing them over the dates or each other.
    bars.title.overlay = False
    bars.legend.position = 'b'
    bars.legend.overlay = False
    bars.width, bars.height = 26, 12
    ws.add_chart(bars, 'E2')


def _types_sheet(ws, data, labels, currency):
    from openpyxl.chart import PieChart, Reference
    from openpyxl.chart.label import DataLabelList
    from openpyxl.chart.marker import DataPoint

    ws.title = labels['sheet_types']
    revenue_header = labels['revenue'].format(currency=currency)
    _header(ws, 1, [labels['ticket_type'], labels['sold'], revenue_header, labels['quantity'], labels['remaining']])
    rows = data['by_ticket_type']
    if not rows:
        ws.cell(row=2, column=1, value=labels['no_sales'])
        _widths(ws, [30, 12, 24, 14, 14])
        return
    for i, t in enumerate(rows, start=2):
        # The two built-in pseudo tiers are translated (as on the page); organizer tier names are not.
        name = labels[t['name']] if t['name'] in _PSEUDO_TIERS else _safe(t['name'])
        ws.cell(row=i, column=1, value=name)
        ws.cell(row=i, column=2, value=t['count']).number_format = _COUNT
        ws.cell(row=i, column=3, value=t['revenue']).number_format = _MONEY
        if t['quantity'] is None:
            ws.cell(row=i, column=4, value=labels['unlimited'])
            ws.cell(row=i, column=5, value=labels['unlimited'])
        else:
            ws.cell(row=i, column=4, value=t['quantity']).number_format = _COUNT
            ws.cell(row=i, column=5, value=t['remaining']).number_format = _COUNT
    last = len(rows) + 1
    _total_row(ws, last + 1, labels['total'], [(2, _COUNT), (3, _MONEY)], first=2, last=last)
    _widths(ws, [30, 12, 24, 14, 14])
    ws.freeze_panes = 'A2'

    # A pie of zero revenue (free tickets only) would be empty: chart tickets then.
    value_col = 3 if any(t['revenue'] > 0 for t in rows) else 2
    pie = PieChart()
    pie.title = labels['types_chart'] if value_col == 3 else labels['sold']
    pie.add_data(Reference(ws, min_col=value_col, min_row=1, max_row=last), titles_from_data=True)
    pie.set_categories(Reference(ws, min_col=1, min_row=2, max_row=last))
    # Percent only: Excel shows every unset flag, which piles the series name,
    # the category and the amount onto each slice (the legend names them).
    pie.dataLabels = DataLabelList(
        showPercent=True, showVal=False, showCatName=False, showSerName=False, showLegendKey=False
    )
    pie.title.overlay = False
    pie.legend.overlay = False
    # One brand colour per slice, in the order of the rows (the largest first).
    for index in range(len(rows)):
        point = DataPoint(idx=index)
        _fill(point, _SERIES[index % len(_SERIES)])
        pie.series[0].dPt.append(point)
    pie.legend.position = 'r'
    pie.width, pie.height = 16, 10
    ws.add_chart(pie, 'G2')


def _promoters_sheet(ws, data, labels, currency):
    from openpyxl.chart import BarChart, Reference

    ws.title = labels['sheet_promoters']
    revenue_header = labels['revenue'].format(currency=currency)
    _header(ws, 1, [labels['promoter'], labels['sold'], revenue_header])
    rows = data['by_affiliate']
    if not rows:
        ws.cell(row=2, column=1, value=labels['no_promoters'])
        _widths(ws, [30, 12, 24])
        return
    for i, a in enumerate(rows, start=2):
        ws.cell(row=i, column=1, value=_safe(a['name']))
        ws.cell(row=i, column=2, value=a['count']).number_format = _COUNT
        ws.cell(row=i, column=3, value=a['revenue']).number_format = _MONEY
    last = len(rows) + 1
    _total_row(ws, last + 1, labels['total'], [(2, _COUNT), (3, _MONEY)], first=2, last=last)
    _widths(ws, [30, 12, 24])
    ws.freeze_panes = 'A2'

    chart = BarChart()
    chart.type = 'bar'
    chart.title = labels['promoters_chart']
    chart.add_data(Reference(ws, min_col=3, min_row=1, max_row=last), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=last))
    chart.legend = None
    chart.title.overlay = False
    chart.gapWidth = 50
    # A horizontal bar chart draws its first category at the bottom; flip it so
    # the top promoter is on top, as in the table.
    chart.x_axis.scaling.orientation = 'maxMin'
    # ... which would move the amounts to the top: keep them under the bars.
    chart.y_axis.crosses = 'max'
    chart.y_axis.number_format = '#,##0'
    chart.y_axis.majorGridlines.spPr = _line_props(_GRID)
    _fill(chart.series[0], _BRAND)
    _show_axes(chart)
    chart.width, chart.height = 22, max(7, 1.2 * len(rows) + 4)
    ws.add_chart(chart, 'E2')


# ── Helpers ──


def _local(moment, tz):
    """An aware datetime as a naive one on the business-zone clock (Excel has no zones)."""
    if moment is None:
        return None
    return timezone.localtime(moment, tz).replace(tzinfo=None)


def _header(ws, row, titles):
    from openpyxl.styles import Alignment, Font, PatternFill

    fill = PatternFill('solid', fgColor=_HEADER_FILL)
    font = Font(bold=True, color='FFFFFF')
    for col, title in enumerate(titles, start=1):
        cell = ws.cell(row=row, column=col, value=title)
        cell.fill = fill
        cell.font = font
        cell.alignment = Alignment(vertical='center', horizontal='left', wrap_text=True)
    ws.row_dimensions[row].height = 22


def _total_row(ws, row, label, columns, first, last):
    """A bold row of SUM formulas, so the totals follow any edit of the rows above."""
    from openpyxl.styles import Border, Font, Side
    from openpyxl.utils import get_column_letter

    bold = Font(bold=True)
    top = Border(top=Side(style='thin', color='9CA3AF'))
    ws.cell(row=row, column=1, value=label).font = bold
    ws.cell(row=row, column=1).border = top
    for col, number_format in columns:
        letter = get_column_letter(col)
        cell = ws.cell(row=row, column=col, value=f'=SUM({letter}{first}:{letter}{last})')
        cell.font = bold
        cell.border = top
        cell.number_format = number_format


def _widths(ws, widths):
    from openpyxl.utils import get_column_letter

    for i, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width


def _show_axes(*charts):
    # openpyxl ≥ 3.1 hides axes unless `delete` is set explicitly.
    for chart in charts:
        chart.x_axis.delete = False
        chart.y_axis.delete = False


def _fill(element, color):
    """A solid fill (and matching outline) for a series or a data point."""
    from openpyxl.chart.shapes import GraphicalProperties

    element.graphicalProperties = GraphicalProperties(solidFill=color)
    element.graphicalProperties.line.solidFill = color


def _line_props(color):
    """Thin gridlines in `color`."""
    from openpyxl.chart.shapes import GraphicalProperties

    props = GraphicalProperties()
    props.line.solidFill = color
    props.line.width = 6350  # 0.5 pt
    return props
