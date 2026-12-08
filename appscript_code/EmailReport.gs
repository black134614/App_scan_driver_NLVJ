/**
 * Báo cáo email hàng ngày
 */

function getReportContextForNgayXuat_(dateKey) {
  var displayDate = formatDisplayDateFromKey_(dateKey);
  var reviews = getReviewsByDate_(dateKey);
  var orders = getAllDonGiaoHang_().filter(function (order) {
    return order.ngayXuat === dateKey;
  });
  var ratedMaDonSet = getRatedMaDonSet_(reviews);
  var unratedOrders = orders.filter(function (order) {
    return !ratedMaDonSet[normalizeCode_(order.maDon)];
  });
  var threshold = Number(getConfigValue_('LOW_SCORE_THRESHOLD', CONFIG.DEFAULT_LOW_SCORE_THRESHOLD));
  var html = buildReportHtml_(reviews, displayDate, threshold, orders, unratedOrders);
  var subject = '[MiniStop] Báo cáo đánh giá giao hàng ngày xuất ' + displayDate;

  return {
    dateKey: dateKey,
    displayDate: displayDate,
    reviews: reviews,
    orders: orders,
    unratedOrders: unratedOrders,
    threshold: threshold,
    html: html,
    subject: subject,
    hasAnyRating: reviews.length > 0
  };
}

function getOldestNgayXuatReportPreviewContext_() {
  var dateKey = getOldestNgayXuatKey_();
  if (!dateKey) {
    return {
      dateKey: '',
      displayDate: '(không có dữ liệu)',
      reviews: [],
      orders: [],
      unratedOrders: [],
      threshold: Number(getConfigValue_('LOW_SCORE_THRESHOLD', CONFIG.DEFAULT_LOW_SCORE_THRESHOLD)),
      html: '<p>Không có dữ liệu trên DonGiaoHang hoặc DanhGia.</p>',
      subject: '[MiniStop] Báo cáo đánh giá giao hàng',
      hasAnyRating: false,
      noData: true
    };
  }
  var ctx = getReportContextForNgayXuat_(dateKey);
  ctx.noData = false;
  return ctx;
}

function sendDailyReport() {
  var dateKey = getOldestNgayXuatKey_();
  if (!dateKey) {
    Logger.log('Không có dữ liệu DonGiaoHang/DanhGia — bỏ qua báo cáo.');
    return;
  }

  if (!hasAnyRatingForNgayXuat_(dateKey)) {
    Logger.log('Bỏ qua: NgayXuat ' + dateKey + ' chưa có đánh giá.');
    return;
  }

  var ctx = getReportContextForNgayXuat_(dateKey);
  var emails = getReportEmails_();

  if (!emails.length) {
    Logger.log('Không có email nhận báo cáo.');
    return;
  }

  sendReportEmail_(ctx, emails, {
    subject: ctx.subject,
    testMode: false
  });

  Logger.log('Đã gửi báo cáo NgayXuat ' + ctx.displayDate + ' tới ' + emails.join(', '));

  var shouldReset = String(getConfigValue_('RESET_AFTER_REPORT', 'true')).toLowerCase() === 'true';
  if (shouldReset) {
    var stats = resetDataAfterReport_(dateKey);
    Logger.log('Đã reset lô NgayXuat=' + dateKey + '. DanhGia=' + stats.danhGia +
      ', DonGiaoHang=' + stats.donGiao + ', chưa đánh giá=' + stats.donChuaDanhGia);
  }
}

function sendTestDailyReport() {
  var ctx = getOldestNgayXuatReportPreviewContext_();
  var emails = getReportEmails_();

  if (!emails.length) {
    SpreadsheetApp.getUi().alert('Chưa cấu hình REPORT_EMAILS trong tab Config.');
    return;
  }

  if (ctx.noData) {
    SpreadsheetApp.getUi().alert('Không có dữ liệu trên DonGiaoHang hoặc DanhGia.');
    return;
  }

  sendReportEmail_(ctx, emails, {
    subject: '[TEST] ' + ctx.subject,
    testMode: true
  });

  var gateNote = ctx.hasAnyRating
    ? 'Lô này đủ điều kiện gửi tự động (đã có đánh giá).'
    : 'Lô này CHƯA đủ điều kiện gửi tự động (chưa có đánh giá nào).';

  SpreadsheetApp.getUi().alert(
    'Đã gửi email thử nghiệm (kèm file Excel) tới:\n' + emails.join('\n') +
    '\n\nNgayXuat (cũ nhất): ' + ctx.displayDate +
    '\nSố lượt đánh giá: ' + ctx.reviews.length +
    '\nSố đơn chưa đánh giá: ' + ctx.unratedOrders.length +
    '\n\n' + gateNote
  );
}

function sendReportEmail_(ctx, emails, options) {
  var excelBlob = createReportExcelBlob_(ctx);
  var htmlBody = options.testMode
    ? '<p style="color:#e67e22;font-weight:bold;">[EMAIL THỬ NGHIỆM - Không reset dữ liệu]</p>'
    : '';
  htmlBody += ctx.html;
  htmlBody += '<p style="margin-top:16px;"><strong>File đính kèm:</strong> ' +
    excelBlob.getName() + ' (Excel)</p>';

  MailApp.sendEmail({
    to: emails.join(','),
    subject: options.subject,
    htmlBody: htmlBody,
    attachments: [excelBlob]
  });
}

/**
 * Tạo file Excel (.xlsx) báo cáo gồm 2-3 sheet:
 * - TongHopTaiXe: tổng hợp theo tài xế
 * - ChiTietDanhGia: chi tiết từng lượt đánh giá
 * - DiemThap: cảnh báo điểm thấp (nếu có)
 */
function createReportExcelBlob_(ctx) {
  var summary = aggregateByDriver_(ctx.reviews);
  var lowScores = ctx.reviews.filter(function (r) {
    return r.tongDiem < ctx.threshold;
  });
  var fileName = 'BaoCaoDanhGia_' + ctx.dateKey + '.xlsx';
  var tempSs = SpreadsheetApp.create('Temp_BaoCao_' + ctx.dateKey);
  var tempId = tempSs.getId();

  try {
    var summarySheet = tempSs.getSheets()[0];
    summarySheet.setName('TongHopTaiXe');
    writeSummarySheet_(summarySheet, summary, ctx.displayDate, ctx.reviews.length);

    var detailSheet = tempSs.insertSheet('ChiTietDanhGia');
    writeDetailSheet_(detailSheet, ctx.reviews);

    if (lowScores.length > 0) {
      var lowSheet = tempSs.insertSheet('DiemThap');
      writeLowScoreSheet_(lowSheet, lowScores, ctx.threshold);
    }

    if (ctx.unratedOrders.length > 0) {
      var unratedSheet = tempSs.insertSheet('DonChuaDanhGia');
      writeUnratedOrdersSheet_(unratedSheet, ctx.unratedOrders);
    }

    SpreadsheetApp.flush();
    Utilities.sleep(800);

    return exportSpreadsheetAsXlsx_(tempId, fileName);
  } finally {
    DriveApp.getFileById(tempId).setTrashed(true);
  }
}

/**
 * Xuất Google Spreadsheet sang .xlsx qua export URL (getBlob().getAs() không hỗ trợ)
 */
function exportSpreadsheetAsXlsx_(spreadsheetId, fileName) {
  var url = 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/export?format=xlsx';
  var response = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });

  if (response.getResponseCode() !== 200) {
    throw new Error('Không thể xuất file Excel (HTTP ' + response.getResponseCode() + ').');
  }

  return response.getBlob().setName(fileName);
}

function writeSummarySheet_(sheet, summary, displayDate, totalReviews) {
  sheet.getRange(1, 1).setValue('BÁO CÁO ĐÁNH GIÁ CHẤT LƯỢNG GIAO HÀNG');
  sheet.getRange(2, 1).setValue('Ngày xuất: ' + displayDate);
  sheet.getRange(3, 1).setValue('Tổng lượt đánh giá: ' + totalReviews);

  var headers = [
    'Mã NV', 'Tên NV', 'Mã xe', 'Số lượt',
    'TB Đúng giờ', 'TB Thái độ', 'TB Quy trình',
    'TB Bảo quản', 'TB Sự cố', 'TB Tổng'
  ];
  sheet.getRange(5, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');

  if (summary.length === 0) {
    sheet.getRange(6, 1).setValue('Không có đánh giá nào trong ngày.');
    return;
  }

  var rows = summary.map(function (item) {
    return [
      item.maNV,
      item.tenNV,
      item.maXe,
      item.count,
      round1_(item.avgDungGio),
      round1_(item.avgThaiDo),
      round1_(item.avgQuyTrinh),
      round1_(item.avgBaoQuan),
      round1_(item.avgSuCo),
      round1_(item.avgTotal)
    ];
  });

  sheet.getRange(6, 1, rows.length, headers.length).setValues(rows);
  sheet.autoResizeColumns(1, headers.length);
}

function writeDetailSheet_(sheet, reviews) {
  var headers = [
    'Thời gian', 'Mã đơn', 'Ngày xuất', 'Mã cửa hàng', 'Mã xe',
    'Mã NV', 'Tên NV', 'Đúng giờ', 'Thái độ', 'Tuân thủ quy trình',
    'Bảo quản hàng hóa', 'Xử lý sự cố', 'Tổng điểm', 'Góp ý', 'IP'
  ];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');

  if (reviews.length === 0) {
    sheet.getRange(2, 1).setValue('Không có dữ liệu.');
    return;
  }

  var rows = reviews.map(function (r) {
    return [
      r.timestamp,
      r.maDon,
      r.ngayXuat,
      r.maCuaHang,
      r.maXe,
      r.maNV,
      r.tenNV,
      r.diemDungGio,
      r.diemThaiDo,
      r.diemQuyTrinh,
      r.diemBaoQuan,
      r.diemSuCo,
      r.tongDiem,
      r.gopY,
      r.ip || ''
    ];
  });

  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sheet.autoResizeColumns(1, headers.length);
}

function writeUnratedOrdersSheet_(sheet, unratedOrders) {
  sheet.getRange(1, 1).setValue('Đơn giao hàng chưa được cửa hàng đánh giá');
  var headers = ['Mã đơn', 'Ngày xuất', 'Mã cửa hàng', 'Tên cửa hàng', 'Mã xe', 'Trạng thái'];
  sheet.getRange(3, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');

  if (unratedOrders.length === 0) {
    sheet.getRange(4, 1).setValue('Không có đơn chưa đánh giá.');
    return;
  }

  var rows = unratedOrders.map(function (order) {
    return [
      order.maDon,
      order.ngayXuat,
      order.maCuaHang,
      order.tenCuaHang,
      order.maXe,
      order.trangThai || 'MOI'
    ];
  });

  sheet.getRange(4, 1, rows.length, headers.length).setValues(rows);
  sheet.autoResizeColumns(1, headers.length);
}

function writeLowScoreSheet_(sheet, lowScores, threshold) {
  sheet.getRange(1, 1).setValue('Cảnh báo điểm thấp (dưới ' + threshold + ')');
  var headers = ['Mã đơn', 'Cửa hàng', 'Tài xế', 'Tổng điểm', 'Góp ý'];
  sheet.getRange(3, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');

  var rows = lowScores.map(function (r) {
    return [r.maDon, r.maCuaHang, r.tenNV, r.tongDiem, r.gopY];
  });

  sheet.getRange(4, 1, rows.length, headers.length).setValues(rows);
  sheet.autoResizeColumns(1, headers.length);
}

function round1_(value) {
  return Math.round(value * 10) / 10;
}

function previewDailyReport() {
  var ctx = getOldestNgayXuatReportPreviewContext_();
  var emails = getReportEmails_();

  var gateNote = ctx.noData
    ? 'Không có dữ liệu trên sheet vận hành.'
    : (ctx.hasAnyRating
      ? 'Lô NgayXuat cũ nhất này <strong>đủ điều kiện</strong> gửi tự động (đã có ≥1 đánh giá).'
      : 'Lô NgayXuat cũ nhất này <strong>chưa đủ điều kiện</strong> gửi tự động (chưa có đánh giá).');

  var header = '<div style="background:#fff3cd;padding:12px;margin-bottom:16px;border-radius:6px;">' +
    '<strong>Xem trước báo cáo email</strong><br>' +
    'NgayXuat (cũ nhất): ' + ctx.displayDate + ' | Lượt đánh giá: ' + ctx.reviews.length +
    ' | Đơn chưa đánh giá: ' + ctx.unratedOrders.length + '<br>' +
    'Gửi tới: ' + (emails.length ? emails.join(', ') : '(chưa cấu hình email)') + '<br>' +
    'File đính kèm khi gửi: <strong>BaoCaoDanhGia_' + (ctx.dateKey || 'yyyy-MM-dd') + '.xlsx</strong><br>' +
    '<em>' + gateNote + '</em><br>' +
    '<em>Sau khi gửi báo cáo chính thức: các dòng cùng NgayXuat được lưu vào DanhGia_LuuTru rồi xóa khỏi sheet vận hành.</em>' +
    '</div>';

  var output = HtmlService.createHtmlOutput(header + ctx.html)
    .setWidth(960)
    .setHeight(640);

  SpreadsheetApp.getUi().showModalDialog(output, 'Xem trước báo cáo email');
}

function buildReportHtml_(reviews, displayDate, threshold, orders, unratedOrders) {
  var summary = aggregateByDriver_(reviews);
  var lowScores = reviews.filter(function (r) {
    return r.tongDiem < threshold;
  });
  orders = orders || [];
  unratedOrders = unratedOrders || [];

  var html = [];
  html.push('<html><body style="font-family:Arial,sans-serif;color:#333;">');
  html.push('<h2>Báo cáo đánh giá chất lượng giao hàng</h2>');
  html.push('<p><strong>Ngày xuất (NgayXuat):</strong> ' + displayDate + '</p>');
  html.push('<p><strong>Tổng lượt đánh giá (lô này):</strong> ' + reviews.length + '</p>');
  html.push('<p><strong>Tổng đơn giao hàng (lô này):</strong> ' + orders.length + '</p>');
  html.push('<p><strong>Đơn chưa được đánh giá:</strong> ' + unratedOrders.length + '</p>');

  html.push('<h3>Tổng hợp theo tài xế</h3>');
  if (summary.length === 0) {
    html.push('<p>Không có đánh giá nào trong ngày.</p>');
  } else {
    html.push('<table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:900px;">');
    html.push('<tr style="background:#f0f0f0;">');
    html.push('<th>Mã NV</th><th>Tên NV</th><th>Mã xe</th><th>Số lượt</th>');
    html.push('<th>TB Đúng giờ</th><th>TB Thái độ</th><th>TB Quy trình</th>');
    html.push('<th>TB Bảo quản</th><th>TB Sự cố</th><th>TB Tổng</th>');
    html.push('</tr>');

    summary.forEach(function (item) {
      html.push('<tr>');
      html.push('<td>' + escapeHtml_(item.maNV) + '</td>');
      html.push('<td>' + escapeHtml_(item.tenNV) + '</td>');
      html.push('<td>' + escapeHtml_(item.maXe) + '</td>');
      html.push('<td align="center">' + item.count + '</td>');
      html.push('<td align="center">' + item.avgDungGio.toFixed(1) + '</td>');
      html.push('<td align="center">' + item.avgThaiDo.toFixed(1) + '</td>');
      html.push('<td align="center">' + item.avgQuyTrinh.toFixed(1) + '</td>');
      html.push('<td align="center">' + item.avgBaoQuan.toFixed(1) + '</td>');
      html.push('<td align="center">' + item.avgSuCo.toFixed(1) + '</td>');
      html.push('<td align="center"><strong>' + item.avgTotal.toFixed(1) + '</strong></td>');
      html.push('</tr>');
    });
    html.push('</table>');
  }

  if (unratedOrders.length > 0) {
    html.push('<h3 style="color:#d35400;">Đơn chưa được cửa hàng đánh giá</h3>');
    html.push('<p>Các đơn sau sẽ được lưu vào <strong>DanhGia_LuuTru</strong> với trạng thái <strong>CHUA_DANH_GIA</strong> khi reset sau báo cáo.</p>');
    html.push('<table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:900px;">');
    html.push('<tr style="background:#fdebd0;">');
    html.push('<th>Mã đơn</th><th>Ngày xuất</th><th>Cửa hàng</th><th>Mã xe</th><th>Trạng thái</th>');
    html.push('</tr>');
    unratedOrders.forEach(function (order) {
      html.push('<tr>');
      html.push('<td>' + escapeHtml_(order.maDon) + '</td>');
      html.push('<td>' + escapeHtml_(order.ngayXuat) + '</td>');
      html.push('<td>' + escapeHtml_(order.maCuaHang) + ' - ' + escapeHtml_(order.tenCuaHang) + '</td>');
      html.push('<td>' + escapeHtml_(order.maXe) + '</td>');
      html.push('<td>' + escapeHtml_(order.trangThai || 'MOI') + '</td>');
      html.push('</tr>');
    });
    html.push('</table>');
  }

  if (lowScores.length > 0) {
    html.push('<h3 style="color:#c0392b;">Cảnh báo điểm thấp (dưới ' + threshold + ')</h3>');
    html.push('<table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:900px;">');
    html.push('<tr style="background:#fdecea;">');
    html.push('<th>Mã đơn</th><th>Cửa hàng</th><th>Tài xế</th><th>Tổng điểm</th><th>Góp ý</th>');
    html.push('</tr>');
    lowScores.forEach(function (r) {
      html.push('<tr>');
      html.push('<td>' + escapeHtml_(r.maDon) + '</td>');
      html.push('<td>' + escapeHtml_(r.maCuaHang) + '</td>');
      html.push('<td>' + escapeHtml_(r.tenNV) + '</td>');
      html.push('<td align="center">' + r.tongDiem + '</td>');
      html.push('<td>' + escapeHtml_(r.gopY) + '</td>');
      html.push('</tr>');
    });
    html.push('</table>');
  }

  html.push('<p style="color:#888;font-size:12px;margin-top:24px;">Email tự động từ hệ thống đánh giá giao hàng MiniStop.</p>');
  html.push('<p style="font-size:13px;">Chi tiết đầy đủ xem trong <strong>file Excel (.xlsx) đính kèm</strong>.</p>');
  html.push('</body></html>');
  return html.join('');
}

function aggregateByDriver_(reviews) {
  var map = {};

  reviews.forEach(function (r) {
    var key = (r.maNV || '') + '|' + (r.tenNV || '') + '|' + (r.maXe || '');
    if (!map[key]) {
      map[key] = {
        maNV: r.maNV,
        tenNV: r.tenNV,
        maXe: r.maXe,
        count: 0,
        sumDungGio: 0,
        sumThaiDo: 0,
        sumQuyTrinh: 0,
        sumBaoQuan: 0,
        sumSuCo: 0,
        sumTotal: 0
      };
    }
    var item = map[key];
    item.count++;
    item.sumDungGio += r.diemDungGio;
    item.sumThaiDo += r.diemThaiDo;
    item.sumQuyTrinh += r.diemQuyTrinh;
    item.sumBaoQuan += r.diemBaoQuan;
    item.sumSuCo += r.diemSuCo;
    item.sumTotal += r.tongDiem;
  });

  return Object.keys(map).map(function (key) {
    var item = map[key];
    return {
      maNV: item.maNV,
      tenNV: item.tenNV,
      maXe: item.maXe,
      count: item.count,
      avgDungGio: item.sumDungGio / item.count,
      avgThaiDo: item.sumThaiDo / item.count,
      avgQuyTrinh: item.sumQuyTrinh / item.count,
      avgBaoQuan: item.sumBaoQuan / item.count,
      avgSuCo: item.sumSuCo / item.count,
      avgTotal: item.sumTotal / item.count
    };
  }).sort(function (a, b) {
    return b.avgTotal - a.avgTotal;
  });
}

function escapeHtml_(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
