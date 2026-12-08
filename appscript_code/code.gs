  /**
 * Entry point Web App & API handlers
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var apiKey = getConfigValue_('API_KEY', '');

    if (apiKey && data.apiKey !== apiKey) {
      return jsonResponse_({ success: false, error: 'API key không hợp lệ.' });
    }

    if (data.action === 'uploadDon') {
      return jsonResponse_(uploadDonGiaoHang(data.rows || []));
    }

    if (data.action === 'submitRating') {
      return jsonResponse_(submitRating(data.payload || data));
    }

    return jsonResponse_({ success: false, error: 'Action không hợp lệ.' });
  } catch (err) {
    return jsonResponse_({ success: false, error: err.message });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var store = String(params.store || '').trim();
  var vehicle = String(params.vehicle || '').trim();
  var order = String(params.order || '').trim();
  var date = String(params.date || '').trim();
  var deviceId = String(params.deviceId || '').trim();

  var template = HtmlService.createTemplateFromFile('form');
  template.store = store;
  template.vehicle = vehicle;
  template.order = order;
  template.date = date;
  template.deviceId = deviceId;
  template.companyName = CONFIG.COMPANY_NAME;
  template.criteriaJson = JSON.stringify(CONFIG.CRITERIA);
  template.totalMax = CONFIG.TOTAL_MAX;
  template.deviceLockEpoch = getDeviceLockEpoch_();
  template.deviceLockEpochJson = JSON.stringify(getDeviceLockEpoch_());

  return template
    .evaluate()
    .setTitle('Chấm điểm chất lượng giao hàng')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Legacy QR: ?store=&vehicle=&order=
 * Shared truck QR: ?vehicle=&date=yyyy-mm-dd (+ optional store after picker)
 */
function getOrderContext(store, vehicle, order, deviceId, clientIp, date) {
  try {
    var maDon = String(order || '').trim();
    var maCuaHang = String(store || '').trim();
    var maXe = normalizeCode_(vehicle);
    var dateKey = String(date || '').trim();
    clientIp = String(clientIp || '').trim();

    // Shared QR flow: vehicle + date, no order yet → return store list
    if (!maDon && maXe && dateKey) {
      return getTruckLandingContext_(maXe, dateKey, maCuaHang, deviceId, clientIp);
    }

    if (!maDon) {
      return { success: false, error: 'Thiếu mã đơn hàng hoặc thiếu xe/ngày trong link QR.' };
    }

    return buildOrderFormContext_(maDon, maCuaHang, maXe, deviceId, clientIp);
  } catch (err) {
    return { success: false, error: 'Lỗi hệ thống: ' + err.message };
  }
}

function getTruckLandingContext_(maXe, dateKey, maCuaHang, deviceId, clientIp) {
  var stores = listOrdersForVehicleDate_(maXe, dateKey);
  if (!stores.length) {
    logAction_({
      maDon: '',
      maCuaHang: maCuaHang || '',
      maXe: maXe,
      deviceId: deviceId,
      ip: clientIp,
      action: 'SCAN_FAIL',
      message: 'Không có đơn cho xe/ngày: ' + maXe + ' / ' + dateKey
    });
    return {
      success: false,
      error: 'Không tìm thấy đơn giao hàng cho xe ' + maXe + ' ngày ' + dateKey +
        '. Kiểm tra đã upload sheet XE chưa.'
    };
  }

  // Optional: store already in URL → resolve straight to that order
  if (maCuaHang) {
    var matched = findOrderByVehicleStoreDate_(maXe, maCuaHang, dateKey);
    if (!matched) {
      return { success: false, error: 'Cửa hàng không thuộc xe/ngày trên phiếu.' };
    }
    return buildOrderFormContext_(matched.maDon, matched.maCuaHang, maXe, deviceId, clientIp);
  }

  var driver = findDriverByVehicle_(maXe);
  logAction_({
    maDon: '',
    maCuaHang: '',
    maXe: maXe,
    deviceId: deviceId,
    ip: clientIp,
    action: 'SCAN_OK',
    message: 'QR xe — chọn cửa hàng (' + stores.length + ')'
  });

  return {
    success: true,
    mode: 'pickStore',
    vehicle: maXe,
    date: dateKey,
    stores: stores,
    driver: driver,
    criteria: CONFIG.CRITERIA,
    totalMax: CONFIG.TOTAL_MAX,
    todayKey: getTodayKey_(),
    deviceLockEpoch: getDeviceLockEpoch_()
  };
}

function buildOrderFormContext_(maDon, maCuaHang, maXe, deviceId, clientIp) {
  var orderInfo = findOrder_(maDon);
  if (!orderInfo) {
    logAction_({
      maDon: maDon,
      maCuaHang: maCuaHang,
      maXe: maXe,
      deviceId: deviceId,
      action: 'SCAN_FAIL',
      message: 'Không tìm thấy đơn hàng'
    });
    return { success: false, error: 'Đơn hàng không tồn tại hoặc chưa được upload lên hệ thống.' };
  }

  if (maCuaHang && normalizeCode_(orderInfo.maCuaHang) !== normalizeCode_(maCuaHang)) {
    return { success: false, error: 'Mã cửa hàng không khớp với đơn hàng.' };
  }

  if (maXe && orderInfo.maXe !== maXe) {
    return { success: false, error: 'Mã xe không khớp với đơn hàng.' };
  }

  var driver = findDriverByVehicle_(orderInfo.maXe);
  var fraudCheck = deviceId ? checkDeviceAntiFraud_(deviceId, maDon, clientIp) : { blocked: false };

  logAction_({
    maDon: maDon,
    maCuaHang: orderInfo.maCuaHang,
    maXe: orderInfo.maXe,
    deviceId: deviceId,
    ip: clientIp,
    action: fraudCheck.blocked ? 'SCAN_BLOCKED' : 'SCAN_OK',
    message: fraudCheck.blocked ? fraudCheck.message : 'Mở form đánh giá'
  });

  return {
    success: true,
    mode: 'rate',
    alreadyRated: fraudCheck.blocked,
    blockMessage: fraudCheck.blocked ? fraudCheck.message : '',
    blockCode: fraudCheck.blocked ? fraudCheck.code : '',
    order: {
      maDon: orderInfo.maDon,
      ngayXuat: orderInfo.ngayXuat,
      maCuaHang: orderInfo.maCuaHang,
      tenCuaHang: orderInfo.tenCuaHang,
      maXe: orderInfo.maXe
    },
    driver: driver,
    criteria: CONFIG.CRITERIA,
    totalMax: CONFIG.TOTAL_MAX,
    todayKey: getTodayKey_(),
    deviceLockEpoch: getDeviceLockEpoch_(),
    storageKeyOrder: buildStorageKeyOrder_(maDon)
  };
}

function submitRating(payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { success: false, error: 'Hệ thống đang xử lý, vui lòng thử lại sau vài giây.' };
  }

  try {
    payload = payload || {};

    var maDon = String(payload.maDon || '').trim();
    var deviceId = String(payload.deviceId || '').trim();
    var clientIp = String(payload.clientIp || '').trim();
    var scores = payload.scores || {};

    if (!maDon || !deviceId) {
      return { success: false, error: 'Thiếu thông tin xác thực thiết bị.' };
    }

    var orderInfo = findOrder_(maDon);
    if (!orderInfo) {
      return { success: false, error: 'Đơn hàng không hợp lệ.' };
    }

    var fraudCheck = checkDeviceAntiFraud_(deviceId, maDon, clientIp);
    if (fraudCheck.blocked) {
      logAction_({
        maDon: maDon,
        maCuaHang: orderInfo.maCuaHang,
        maXe: orderInfo.maXe,
        deviceId: deviceId,
        ip: clientIp,
        action: 'SUBMIT_BLOCKED',
        message: fraudCheck.message
      });
      return { success: false, error: fraudCheck.message };
    }

    var validation = validateScores_(scores);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    var driver = findDriverByVehicle_(orderInfo.maXe);

    saveDeviceLock_(deviceId, orderInfo.maDon, getTodayKey_(), clientIp);

    saveRating_({
      maDon: orderInfo.maDon,
      ngayXuat: orderInfo.ngayXuat,
      maCuaHang: orderInfo.maCuaHang,
      maXe: orderInfo.maXe,
      maNV: driver.maNV,
      tenNV: driver.tenNV,
      diemDungGio: validation.scores.dungGio,
      diemThaiDo: validation.scores.thaiDo,
      diemQuyTrinh: validation.scores.quyTrinh,
      diemBaoQuan: validation.scores.baoQuan,
      diemSuCo: validation.scores.suCo,
      tongDiem: validation.total,
      gopY: String(payload.gopY || '').substring(0, 500),
      deviceId: deviceId,
      ip: clientIp
    });

    logAction_({
      maDon: maDon,
      maCuaHang: orderInfo.maCuaHang,
      maXe: orderInfo.maXe,
      deviceId: deviceId,
      ip: clientIp,
      action: 'SUBMIT_OK',
      message: 'Tổng điểm: ' + validation.total
    });

    return {
      success: true,
      totalScore: validation.total,
      deviceLockEpoch: getDeviceLockEpoch_(),
      storageKeyOrder: buildStorageKeyOrder_(maDon)
    };
  } catch (err) {
    return { success: false, error: 'Lỗi khi lưu đánh giá: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

function validateScores_(scores) {
  var map = {
    dungGio: 20,
    thaiDo: 30,
    quyTrinh: 20,
    baoQuan: 20,
    suCo: 10
  };

  var validated = {};
  var total = 0;

  for (var key in map) {
    if (!map.hasOwnProperty(key)) continue;
    var value = Number(scores[key]);
    if (isNaN(value) || value < 0 || value > map[key]) {
      return { valid: false, error: 'Điểm không hợp lệ cho tiêu chí: ' + key };
    }
    validated[key] = value;
    total += value;
  }

  return { valid: true, scores: validated, total: total };
}

function uploadDonGiaoHang(rows) {
  if (!rows || !rows.length) {
    return { success: false, error: 'Không có dữ liệu để upload.' };
  }

  var sheet = getSheet_(CONFIG.SHEETS.DON_GIAO_HANG);
  var values = [];

  rows.forEach(function (row) {
    if (!row.maDon) return;
    values.push([
      String(row.maDon).trim(),
      row.ngayXuat || new Date(),
      String(row.maCuaHang || '').trim(),
      String(row.tenCuaHang || '').trim(),
      normalizeCode_(row.maXe),
      String(row.trangThai || 'MOI').trim()
    ]);
  });

  if (!values.length) {
    return { success: false, error: 'Không có dữ liệu để upload.' };
  }

  var startRow = sheet.getLastRow() + 1;
  setSheetValues_(sheet, startRow, 1, values);

  return { success: true, count: values.length };
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Đánh giá giao hàng')
    .addItem('Khởi tạo cấu trúc Sheet', 'setupSheets')
    .addSeparator()
    .addItem('Xem trước email báo cáo (NgayXuat cũ nhất)', 'previewDailyReport')
    .addItem('Gửi email test (NgayXuat cũ nhất)', 'sendTestDailyReport')
    .addItem('Gửi báo cáo & reset lô NgayXuat cũ nhất', 'sendDailyReport')
    .addSeparator()
    .addItem('Reset quyền quét thiết bị (TEST)', 'menuResetDeviceScanForTest')
    .addSeparator()
    .addItem('Xem thông tin trigger & múi giờ', 'showTriggerInfo')
    .addItem('Cài trigger báo cáo (đọc Config giờ:phút)', 'setupDailyTrigger')
    .addItem('Test trigger — sau X phút', 'setupTestReportAfterMinutes')
    .addItem('Test trigger — lúc HH:mm hôm nay', 'setupTestReportAtTime')
    .addItem('Xóa tất cả trigger báo cáo', 'deleteAllReportTriggers')
    .addToUi();
}
