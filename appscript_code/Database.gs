/**
 * Thao tác dữ liệu trên Google Sheet
 */

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet_(name) {
  var sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) {
    throw new Error('Không tìm thấy sheet: ' + name);
  }
  return sheet;
}

function getSheetData_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { headers: sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0], rows: [] };
  }
  var data = sheet.getRange(1, 1, lastRow, sheet.getLastColumn()).getValues();
  return { headers: data[0], rows: data.slice(1) };
}

function rowToObject_(headers, row) {
  var obj = {};
  for (var i = 0; i < headers.length; i++) {
    obj[String(headers[i]).trim()] = row[i];
  }
  return obj;
}

function formatDateKey_(value) {
  if (!value) {
    return '';
  }
  if (value instanceof Date) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.substring(0, 10);
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return str;
}

function normalizeCode_(value) {
  return String(value || '').trim().toUpperCase();
}

var FRAUD_SCRIPT_VERSION = '14';

/** Vị trí cột dự phòng (0-based) khi header sheet bị lệch */
var SHEET_COL_INDEX = {
  DanhGia: { MaDon: 1, MaCuaHang: 3, DeviceId: 14, IP: 15 },
  ThietBiLock: { DeviceId: 0, MaDon: 1, IP: 4, LockEpoch: 5 }
};

function getHeaderIndex_(headers, name) {
  var target = String(name).trim().toUpperCase();
  for (var h = 0; h < headers.length; h++) {
    if (String(headers[h] || '').trim().toUpperCase() === target) {
      return h;
    }
  }
  return -1;
}

function getCellByHeader_(headers, row, headerName, fallbackIndex) {
  var idx = getHeaderIndex_(headers, headerName);
  if (idx < 0) {
    idx = fallbackIndex;
  }
  if (idx < 0 || idx >= row.length) {
    return '';
  }
  var value = row[idx];
  return value === null || value === undefined ? '' : value;
}

function resolveStoreKeyForMaDon_(maDon, fallbackMaCuaHang) {
  var orderInfo = findOrder_(maDon);
  if (orderInfo && String(orderInfo.maCuaHang || '').trim()) {
    return normalizeCode_(orderInfo.maCuaHang);
  }
  return normalizeCode_(fallbackMaCuaHang);
}

function isLockEpochCurrent_(headers, row, currentEpoch) {
  if (getHeaderIndex_(headers, 'LockEpoch') < 0) {
    return true;
  }
  var rowEpoch = normalizeEpoch_(
    getCellByHeader_(headers, row, 'LockEpoch', SHEET_COL_INDEX.ThietBiLock.LockEpoch)
  );
  return rowEpoch === currentEpoch;
}

function rowMatchesDeviceOrIp_(rowDevice, rowIp, deviceKey, ipKey) {
  var matchDevice = deviceKey && rowDevice === deviceKey;
  var matchIp = ipKey && rowIp === ipKey;
  return matchDevice || matchIp;
}

function getRowDeviceId_(row) {
  return String((row && row.DeviceId) || '').trim();
}

function getRowMaDon_(row) {
  return normalizeCode_(row && row.MaDon);
}

function findOrder_(maDon) {
  var sheet = getSheet_(CONFIG.SHEETS.DON_GIAO_HANG);
  var data = getSheetData_(sheet);
  var target = normalizeCode_(maDon);

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (normalizeCode_(row.MaDon) === target) {
      return {
        maDon: String(row.MaDon || '').trim(),
        ngayXuat: formatDateKey_(row.NgayXuat),
        maCuaHang: String(row.MaCuaHang || '').trim(),
        tenCuaHang: String(row.TenCuaHang || '').trim(),
        maXe: normalizeCode_(row.MaXe),
        trangThai: String(row.TrangThai || '').trim()
      };
    }
  }
  return null;
}

/**
 * Danh sách cửa hàng trên 1 xe theo ngày xuất (QR chung theo xe).
 * Trả về mảng { maCuaHang, tenCuaHang, maDon, ngayXuat, maXe }.
 */
function listOrdersForVehicleDate_(maXe, dateKey) {
  var targetXe = normalizeCode_(maXe);
  var targetDate = String(dateKey || '').trim();
  if (!targetXe || !targetDate) {
    return [];
  }

  var results = [];
  var seenStore = {};
  var orders = getAllDonGiaoHang_();

  for (var i = 0; i < orders.length; i++) {
    var order = orders[i];
    if (normalizeCode_(order.maXe) !== targetXe) {
      continue;
    }
    if (String(order.ngayXuat || '').trim() !== targetDate) {
      continue;
    }
    var storeKey = normalizeCode_(order.maCuaHang);
    if (!storeKey || seenStore[storeKey]) {
      continue;
    }
    seenStore[storeKey] = true;
    results.push({
      maCuaHang: String(order.maCuaHang || '').trim(),
      tenCuaHang: String(order.tenCuaHang || '').trim(),
      maDon: String(order.maDon || '').trim(),
      ngayXuat: order.ngayXuat,
      maXe: order.maXe
    });
  }

  results.sort(function (a, b) {
    return String(a.maCuaHang).localeCompare(String(b.maCuaHang), 'vi');
  });
  return results;
}

/** Tìm đúng đơn theo xe + cửa hàng + ngày (sau khi tài xế chọn CH). */
function findOrderByVehicleStoreDate_(maXe, maCuaHang, dateKey) {
  var targetXe = normalizeCode_(maXe);
  var targetStore = normalizeCode_(maCuaHang);
  var targetDate = String(dateKey || '').trim();
  if (!targetXe || !targetStore || !targetDate) {
    return null;
  }

  var orders = getAllDonGiaoHang_();
  for (var i = 0; i < orders.length; i++) {
    var order = orders[i];
    if (normalizeCode_(order.maXe) !== targetXe) {
      continue;
    }
    if (normalizeCode_(order.maCuaHang) !== targetStore) {
      continue;
    }
    if (String(order.ngayXuat || '').trim() !== targetDate) {
      continue;
    }
    return order;
  }
  return null;
}

function findDriverByVehicle_(maXe) {
  var sheet = getSheet_(CONFIG.SHEETS.PHAN_CONG_TAI_XE);
  var data = getSheetData_(sheet);
  var target = normalizeCode_(maXe);

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (normalizeCode_(row.MaXe) === target) {
      return {
        maNV: String(row.MaNV || '').trim(),
        tenNV: String(row.TenNV || '').trim(),
        sdt: String(row.SDT || '').trim()
      };
    }
  }
  return { maNV: '', tenNV: 'Chưa phân công', sdt: '' };
}

function getConfigValue_(key, defaultValue) {
  var raw = getConfigValueRaw_(key);
  if (raw === null || raw === undefined || raw === '') {
    return defaultValue !== undefined ? defaultValue : '';
  }
  if (raw instanceof Date) {
    return Utilities.formatDate(raw, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
  }
  return String(raw).trim();
}

function getConfigValueRaw_(key) {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.CONFIG);
    var data = getSheetData_(sheet);
    for (var i = 0; i < data.rows.length; i++) {
      var row = rowToObject_(data.headers, data.rows[i]);
      if (String(row.Key).trim() === key) {
        return row.Value;
      }
    }
  } catch (e) {
    // Sheet chưa tồn tại
  }
  return null;
}

function setConfigValue_(key, value) {
  var sheet = getSheet_(CONFIG.SHEETS.CONFIG);
  var data = getSheetData_(sheet);
  var keyName = String(key).trim();
  var textValue = String(value);

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (String(row.Key).trim() === keyName) {
      var cell = sheet.getRange(i + 2, 2);
      cell.setNumberFormat('@');
      cell.setValue(textValue);
      return;
    }
  }

  var newRow = data.rows.length + 2;
  sheet.getRange(newRow, 1, newRow, 2).setValues([[keyName, textValue]]);
  sheet.getRange(newRow, 2).setNumberFormat('@');
}

function getDeviceLockEpoch_() {
  return normalizeEpoch_(getConfigValueRaw_('DEVICE_LOCK_EPOCH'));
}

function getTodayKey_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function getReportEmails_() {
  var raw = getConfigValue_('REPORT_EMAILS', 'admin@company.com');
  return raw.split(/[,;\n\r]+/).map(function (email) {
    return email.trim();
  }).filter(function (email) {
    return email.length > 0 && email.indexOf('@') > 0;
  });
}

/**
 * Kiểm tra chống đánh giá trùng trong chu kỳ hiện tại.
 * Giới hạn: tối đa MAX_RATINGS_PER_DEVICE đơn KHÁC NHAU / thiết bị / cửa hàng / chu kỳ.
 */
function checkDeviceAntiFraud_(deviceId, maDon, clientIp) {
  if (!deviceId) {
    return { blocked: true, code: 'NO_DEVICE', message: 'Không xác định được thiết bị.' };
  }

  var orderKey = normalizeCode_(maDon);
  if (!orderKey) {
    return { blocked: true, code: 'NO_ORDER', message: 'Thiếu mã đơn hàng.' };
  }

  var orderInfo = findOrder_(maDon);
  if (!orderInfo) {
    return { blocked: true, code: 'ORDER_NOT_FOUND', message: 'Đơn hàng không tồn tại hoặc chưa được upload.' };
  }

  purgeStaleDeviceLocks_();

  if (hasDanhGiaForOrder_(maDon)) {
    return {
      blocked: true,
      code: 'SAME_ORDER',
      message: 'Đơn hàng này đã được đánh giá trong chu kỳ hiện tại.'
    };
  }

  if (hasDeviceLockForOrder_(deviceId, maDon)) {
    return {
      blocked: true,
      code: 'SAME_ORDER',
      message: 'Thiết bị này đã gửi đánh giá cho đơn hàng này.'
    };
  }

  var maxPerDevice = Number(getConfigValue_('MAX_RATINGS_PER_DEVICE', '2'));
  if (isNaN(maxPerDevice) || maxPerDevice < 1) {
    maxPerDevice = 2;
  }

  var storeKey = normalizeCode_(orderInfo.maCuaHang);
  var ratedOrders = getRatedMaDonForDeviceAtStore_(deviceId, clientIp, storeKey);
  var ratedCount = ratedOrders.length;

  logAction_({
    maDon: maDon,
    maCuaHang: orderInfo.maCuaHang,
    maXe: orderInfo.maXe,
    deviceId: deviceId,
    ip: clientIp || '',
    action: 'FRAUD_COUNT',
    message: FRAUD_SCRIPT_VERSION + ' store=' + storeKey +
      ' ratedCount=' + ratedCount + '/' + maxPerDevice +
      ' | orders=' + ratedOrders.join(',')
  });

  if (ratedCount >= maxPerDevice) {
    return {
      blocked: true,
      code: 'DEVICE_ORDER_LIMIT',
      message: 'Thiết bị này đã đánh giá đủ ' + maxPerDevice +
        ' đơn tại cửa hàng ' + orderInfo.maCuaHang + ' trong chu kỳ hiện tại.'
    };
  }

  purgeOrphanDeviceLocksForOrder_(maDon);

  return { blocked: false };
}

/** MaDon khác nhau đã chấm bởi thiết bị/IP tại 1 cửa hàng (đọc cột theo header + fallback index) */
function getRatedMaDonForDeviceAtStore_(deviceId, clientIp, storeKey) {
  var deviceKey = String(deviceId || '').trim();
  var ipKey = String(clientIp || '').trim();
  var maDonSet = {};
  var cols = SHEET_COL_INDEX.DanhGia;

  var sheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var data = getSheetData_(sheet);
  for (var i = 0; i < data.rows.length; i++) {
    var row = data.rows[i];
    var rowDevice = String(getCellByHeader_(data.headers, row, 'DeviceId', cols.DeviceId) || '').trim();
    var rowIp = String(getCellByHeader_(data.headers, row, 'IP', cols.IP) || '').trim();
    if (!rowMatchesDeviceOrIp_(rowDevice, rowIp, deviceKey, ipKey)) {
      continue;
    }
    var maDonRaw = getCellByHeader_(data.headers, row, 'MaDon', cols.MaDon);
    var maDon = normalizeCode_(maDonRaw);
    if (!maDon) {
      continue;
    }
    var rowStore = resolveStoreKeyForMaDon_(
      maDonRaw,
      getCellByHeader_(data.headers, row, 'MaCuaHang', cols.MaCuaHang)
    );
    if (!rowStore || rowStore !== storeKey) {
      continue;
    }
    maDonSet[maDon] = true;
  }

  try {
    var lockSheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var lockData = getSheetData_(lockSheet);
    var lockCols = SHEET_COL_INDEX.ThietBiLock;
    var currentEpoch = getDeviceLockEpoch_();

    for (var j = 0; j < lockData.rows.length; j++) {
      var lockRow = lockData.rows[j];
      if (!isLockEpochCurrent_(lockData.headers, lockRow, currentEpoch)) {
        continue;
      }
      var lockDevice = String(getCellByHeader_(lockData.headers, lockRow, 'DeviceId', lockCols.DeviceId) || '').trim();
      var lockIp = String(getCellByHeader_(lockData.headers, lockRow, 'IP', lockCols.IP) || '').trim();
      if (!rowMatchesDeviceOrIp_(lockDevice, lockIp, deviceKey, ipKey)) {
        continue;
      }
      var lockMaDonRaw = getCellByHeader_(lockData.headers, lockRow, 'MaDon', lockCols.MaDon);
      var lockMaDon = normalizeCode_(lockMaDonRaw);
      if (!lockMaDon) {
        continue;
      }
      var lockStore = resolveStoreKeyForMaDon_(lockMaDonRaw, '');
      if (!lockStore || lockStore !== storeKey) {
        continue;
      }
      maDonSet[lockMaDon] = true;
    }
  } catch (e) {
    // ThietBiLock không bắt buộc
  }

  return Object.keys(maDonSet);
}

function hasDanhGiaForOrder_(maDon) {
  var sheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var data = getSheetData_(sheet);
  var orderKey = normalizeCode_(maDon);
  var cols = SHEET_COL_INDEX.DanhGia;

  for (var i = 0; i < data.rows.length; i++) {
    var row = data.rows[i];
    var rowMaDon = normalizeCode_(getCellByHeader_(data.headers, row, 'MaDon', cols.MaDon));
    if (rowMaDon === orderKey) {
      return true;
    }
  }
  return false;
}

/** Thiết bị đã khóa đơn này trong epoch hiện tại (chặn gửi trùng khi DanhGia chưa kịp ghi) */
function hasDeviceLockForOrder_(deviceId, maDon) {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var data = getSheetData_(sheet);
    var deviceKey = String(deviceId || '').trim();
    var orderKey = normalizeCode_(maDon);
    var currentEpoch = getDeviceLockEpoch_();
    var cols = SHEET_COL_INDEX.ThietBiLock;

    for (var i = 0; i < data.rows.length; i++) {
      var row = data.rows[i];
      if (!isLockEpochCurrent_(data.headers, row, currentEpoch)) {
        continue;
      }
      var rowDevice = String(getCellByHeader_(data.headers, row, 'DeviceId', cols.DeviceId) || '').trim();
      if (rowDevice !== deviceKey) {
        continue;
      }
      var rowMaDon = normalizeCode_(getCellByHeader_(data.headers, row, 'MaDon', cols.MaDon));
      if (rowMaDon === orderKey) {
        return true;
      }
    }
  } catch (e) {
    // ThietBiLock không bắt buộc
  }
  return false;
}

/** Xóa lock thiết bị của đơn chưa còn dòng đánh giá trên DanhGia */
function purgeOrphanDeviceLocksForOrder_(maDon) {
  if (hasDanhGiaForOrder_(maDon)) {
    return 0;
  }

  try {
    var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var data = getSheetData_(sheet);
    var rowIndexesToDelete = [];
    var orderKey = normalizeCode_(maDon);

    for (var i = 0; i < data.rows.length; i++) {
      var row = rowToObject_(data.headers, data.rows[i]);
      if (normalizeCode_(row.MaDon) === orderKey) {
        rowIndexesToDelete.push(i + 2);
      }
    }

    for (var j = rowIndexesToDelete.length - 1; j >= 0; j--) {
      sheet.deleteRow(rowIndexesToDelete[j]);
    }

    return rowIndexesToDelete.length;
  } catch (e) {
    return 0;
  }
}

function normalizeEpoch_(value) {
  if (value === null || value === undefined || value === '') {
    return '0';
  }
  if (typeof value === 'number' && !isNaN(value)) {
    return String(Math.floor(value));
  }
  var text = String(value).trim();
  if (/^\d+$/.test(text)) {
    return text;
  }
  if (/^\d+\.0+$/.test(text)) {
    return text.split('.')[0];
  }
  return '0';
}

/** Tăng epoch sau reset — client so sánh để xóa localStorage chặn thiết bị cũ */
function bumpDeviceLockEpoch_() {
  var current = Number(getDeviceLockEpoch_());
  if (isNaN(current)) {
    current = 0;
  }
  var epoch = String(current + 1);
  setConfigValue_('DEVICE_LOCK_EPOCH', epoch);
  return epoch;
}

function buildStorageKeyOrder_(maDon) {
  return 'ms_rated_order_' + getDeviceLockEpoch_() + '_' + normalizeCode_(maDon);
}

/** Xóa khóa thiết bị hết hiệu lực (đơn đã xóa hoặc chu kỳ epoch cũ) */
function purgeStaleDeviceLocks_() {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var data = getSheetData_(sheet);
    var rowIndexesToDelete = [];
    var currentEpoch = getDeviceLockEpoch_();
    var cols = SHEET_COL_INDEX.ThietBiLock;
    var hasEpochCol = getHeaderIndex_(data.headers, 'LockEpoch') >= 0;

    for (var i = 0; i < data.rows.length; i++) {
      var row = data.rows[i];
      var maDon = String(getCellByHeader_(data.headers, row, 'MaDon', cols.MaDon) || '').trim();
      var staleEpoch = hasEpochCol && !isLockEpochCurrent_(data.headers, row, currentEpoch);

      if (!maDon || !findOrder_(maDon) || staleEpoch) {
        rowIndexesToDelete.push(i + 2);
      }
    }

    for (var j = rowIndexesToDelete.length - 1; j >= 0; j--) {
      sheet.deleteRow(rowIndexesToDelete[j]);
    }

    return rowIndexesToDelete.length;
  } catch (e) {
    return 0;
  }
}

function saveDeviceLock_(deviceId, maDon, ngayKey, ip) {
  var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
  sheet.appendRow([
    String(deviceId).trim(),
    String(maDon).trim(),
    ngayKey || getTodayKey_(),
    new Date(),
    ip || '',
    getDeviceLockEpoch_()
  ]);
}

function hasExistingRating_(maDon, ngayXuat, deviceId) {
  var fraud = checkDeviceAntiFraud_(deviceId, maDon);
  return fraud.blocked;
}

function saveRating_(payload) {
  var sheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  sheet.appendRow([
    new Date(),
    payload.maDon,
    payload.ngayXuat,
    payload.maCuaHang,
    payload.maXe,
    payload.maNV,
    payload.tenNV,
    payload.diemDungGio,
    payload.diemThaiDo,
    payload.diemQuyTrinh,
    payload.diemBaoQuan,
    payload.diemSuCo,
    payload.tongDiem,
    payload.gopY || '',
    payload.deviceId || '',
    payload.ip || ''
  ]);
}

function logAction_(entry) {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.LOG);
    sheet.appendRow([
      new Date(),
      entry.maDon || '',
      entry.maCuaHang || '',
      entry.maXe || '',
      entry.deviceId || '',
      entry.ip || '',
      entry.action || '',
      entry.message || ''
    ]);
  } catch (e) {
    // Log không bắt buộc
  }
}

function getReviewsByDate_(dateKey) {
  return getAllReviews_().filter(function (review) {
    return review.ngayXuat === dateKey;
  });
}

function getAllReviews_() {
  var sheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var data = getSheetData_(sheet);
  var results = [];

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    results.push(reviewFromDanhGiaRow_(row));
  }
  return results;
}

function reviewFromDanhGiaRow_(row) {
  return {
    timestamp: row.Timestamp,
    maDon: row.MaDon,
    ngayXuat: formatDateKey_(row.NgayXuat),
    maCuaHang: row.MaCuaHang,
    maXe: row.MaXe,
    maNV: row.MaNV,
    tenNV: row.TenNV,
    diemDungGio: Number(row.DiemDungGio) || 0,
    diemThaiDo: Number(row.DiemThaiDo) || 0,
    diemQuyTrinh: Number(row.DiemQuyTrinh) || 0,
    diemBaoQuan: Number(row.DiemBaoQuan) || 0,
    diemSuCo: Number(row.DiemSuCo) || 0,
    tongDiem: Number(row.TongDiem) || 0,
    gopY: row.GopY || '',
    ip: row.IP || ''
  };
}

function getAllDonGiaoHang_() {
  var sheet = getSheet_(CONFIG.SHEETS.DON_GIAO_HANG);
  var data = getSheetData_(sheet);
  var results = [];

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    var maDon = String(row.MaDon || '').trim();
    if (!maDon) {
      continue;
    }
    results.push({
      maDon: maDon,
      ngayXuat: formatDateKey_(row.NgayXuat),
      maCuaHang: String(row.MaCuaHang || '').trim(),
      tenCuaHang: String(row.TenCuaHang || '').trim(),
      maXe: normalizeCode_(row.MaXe),
      trangThai: String(row.TrangThai || '').trim() || 'MOI'
    });
  }
  return results;
}

function getRatedMaDonSet_(reviews) {
  var set = {};
  reviews.forEach(function (review) {
    set[normalizeCode_(review.maDon)] = true;
  });
  return set;
}

/**
 * Sau khi gửi báo cáo: lưu trữ và xóa các dòng có NgayXuat chỉ định.
 */
function resetDataAfterReport_(dateKey) {
  if (!dateKey) {
    dateKey = getOldestNgayXuatKey_();
  }
  var stats = archiveAndClearByNgayXuat_(dateKey);
  logAction_({
    action: 'RESET_DATA',
    message: 'Đã reset lô NgayXuat=' + dateKey + '. DanhGia=' + stats.danhGia +
      ', DonGiaoHang=' + stats.donGiao + ' (chưa đánh giá=' + stats.donChuaDanhGia +
      '), ThietBiLock=' + stats.deviceLocksCleared + ', epoch=' + stats.deviceLockEpoch
  });
  return stats;
}

function getOldestNgayXuatKey_() {
  var dateKeys = [];

  function collectFromSheet(sheetName) {
    var sheet = getSheet_(sheetName);
    var data = getSheetData_(sheet);
    for (var i = 0; i < data.rows.length; i++) {
      var row = rowToObject_(data.headers, data.rows[i]);
      var key = formatDateKey_(row.NgayXuat);
      if (key && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
        dateKeys.push(key);
      }
    }
  }

  try {
    collectFromSheet(CONFIG.SHEETS.DON_GIAO_HANG);
  } catch (e) {
    // Sheet chưa tồn tại
  }
  try {
    collectFromSheet(CONFIG.SHEETS.DANH_GIA);
  } catch (e) {
    // Sheet chưa tồn tại
  }

  if (!dateKeys.length) {
    return '';
  }
  dateKeys.sort();
  return dateKeys[0];
}

function formatDisplayDateFromKey_(dateKey) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return dateKey || '';
  }
  var parts = dateKey.split('-');
  return parts[2] + '/' + parts[1] + '/' + parts[0];
}

function hasAnyRatingForNgayXuat_(dateKey) {
  return getReviewsByDate_(dateKey).length > 0;
}

function getMaDonSetForNgayXuat_(dateKey) {
  var set = {};
  getAllDonGiaoHang_().forEach(function (order) {
    if (order.ngayXuat === dateKey) {
      set[normalizeCode_(order.maDon)] = true;
    }
  });
  getAllReviews_().forEach(function (review) {
    if (review.ngayXuat === dateKey) {
      set[normalizeCode_(review.maDon)] = true;
    }
  });
  return set;
}

function archiveAndClearByNgayXuat_(dateKey) {
  ensureArchiveSheetHeaders_();
  var archivedAt = new Date();
  var maDonSet = getMaDonSetForNgayXuat_(dateKey);
  var danhGiaCount = archiveDanhGiaByNgayXuat_(dateKey, archivedAt);
  var donGiaoStats = archiveDonGiaoHangByNgayXuat_(dateKey, archivedAt);
  deleteSheetRowsByNgayXuat_(CONFIG.SHEETS.DANH_GIA, dateKey);
  deleteSheetRowsByNgayXuat_(CONFIG.SHEETS.DON_GIAO_HANG, dateKey);
  var deviceLocksCleared = purgeDeviceLocksForMaDonSet_(maDonSet);
  purgeLogForMaDonSet_(maDonSet);
  var deviceLockEpoch = bumpDeviceLockEpoch_();
  purgeStaleDeviceLocks_();
  return {
    ngayXuat: dateKey,
    danhGia: danhGiaCount,
    donGiao: donGiaoStats.total,
    donChuaDanhGia: donGiaoStats.unrated,
    deviceLocksCleared: deviceLocksCleared,
    deviceLockEpoch: deviceLockEpoch
  };
}

function archiveAndClearOperationalData_() {
  ensureArchiveSheetHeaders_();
  var archivedAt = new Date();
  var danhGiaCount = archiveAllDanhGia_(archivedAt);
  var donGiaoStats = archiveAllDonGiaoHang_(archivedAt);
  clearSheetDataRows_(CONFIG.SHEETS.DANH_GIA);
  clearSheetDataRows_(CONFIG.SHEETS.DON_GIAO_HANG);
  var deviceLocksCleared = clearAllDeviceLock_();
  var deviceLockEpoch = bumpDeviceLockEpoch_();
  clearAllLog_();
  return {
    danhGia: danhGiaCount,
    donGiao: donGiaoStats.total,
    donChuaDanhGia: donGiaoStats.unrated,
    deviceLocksCleared: deviceLocksCleared,
    deviceLockEpoch: deviceLockEpoch
  };
}

function ensureArchiveSheetHeaders_() {
  var sheet = getSheet_(CONFIG.SHEETS.DANH_GIA_LUU_TRU);
  var headers = SHEET_HEADERS[CONFIG.SHEETS.DANH_GIA_LUU_TRU];
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var existing = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (value) {
    return String(value || '').trim();
  });
  var missing = headers.some(function (header) {
    return existing.indexOf(header) === -1;
  });

  if (existing.join('').trim() === '' || missing) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function setSheetValues_(sheet, startRow, startCol, values) {
  if (!values || !values.length) {
    return;
  }
  // getRange(row, col, numRows, numCols) — tham số 3 là SỐ DÒNG, không phải dòng cuối
  sheet.getRange(startRow, startCol, values.length, values[0].length).setValues(values);
}

function appendArchiveRows_(rows) {
  if (!rows.length) {
    return;
  }
  var archiveSheet = getSheet_(CONFIG.SHEETS.DANH_GIA_LUU_TRU);
  var startRow = archiveSheet.getLastRow() + 1;
  setSheetValues_(archiveSheet, startRow, 1, rows);
}

function archiveAllDanhGia_(archivedAt) {
  var sourceSheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var data = getSheetData_(sourceSheet);
  var rowsToArchive = [];

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (!String(row.MaDon || '').trim()) {
      continue;
    }
    rowsToArchive.push([
      row.Timestamp,
      row.MaDon,
      row.NgayXuat,
      row.MaCuaHang,
      row.MaXe,
      row.MaNV,
      row.TenNV,
      row.DiemDungGio,
      row.DiemThaiDo,
      row.DiemQuyTrinh,
      row.DiemBaoQuan,
      row.DiemSuCo,
      row.TongDiem,
      row.GopY || '',
      row.DeviceId || '',
      row.IP || '',
      'DANH_GIA',
      '',
      'DA_DANH_GIA',
      archivedAt
    ]);
  }

  appendArchiveRows_(rowsToArchive);
  return rowsToArchive.length;
}

function archiveDanhGiaByNgayXuat_(dateKey, archivedAt) {
  var sourceSheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var data = getSheetData_(sourceSheet);
  var rowsToArchive = [];

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (!String(row.MaDon || '').trim()) {
      continue;
    }
    if (formatDateKey_(row.NgayXuat) !== dateKey) {
      continue;
    }
    rowsToArchive.push([
      row.Timestamp,
      row.MaDon,
      row.NgayXuat,
      row.MaCuaHang,
      row.MaXe,
      row.MaNV,
      row.TenNV,
      row.DiemDungGio,
      row.DiemThaiDo,
      row.DiemQuyTrinh,
      row.DiemBaoQuan,
      row.DiemSuCo,
      row.TongDiem,
      row.GopY || '',
      row.DeviceId || '',
      row.IP || '',
      'DANH_GIA',
      '',
      'DA_DANH_GIA',
      archivedAt
    ]);
  }

  appendArchiveRows_(rowsToArchive);
  return rowsToArchive.length;
}

function archiveAllDonGiaoHang_(archivedAt) {
  var orders = getAllDonGiaoHang_();
  var reviews = getAllReviews_();
  var ratedMaDonSet = getRatedMaDonSet_(reviews);
  var rowsToArchive = [];
  var unratedCount = 0;

  orders.forEach(function (order) {
    var isRated = !!ratedMaDonSet[normalizeCode_(order.maDon)];
    if (!isRated) {
      unratedCount++;
    }
    var driver = findDriverByVehicle_(order.maXe);
    rowsToArchive.push([
      '',
      order.maDon,
      order.ngayXuat,
      order.maCuaHang,
      order.maXe,
      driver.maNV,
      driver.tenNV,
      '',
      '',
      '',
      '',
      '',
      '',
      isRated ? 'Đơn đã có đánh giá trong DanhGia' : 'Đơn chưa được cửa hàng đánh giá',
      '',
      '',
      'DON_GIAO',
      order.tenCuaHang,
      isRated ? 'DA_DANH_GIA' : 'CHUA_DANH_GIA',
      archivedAt
    ]);
  });

  appendArchiveRows_(rowsToArchive);
  return {
    total: rowsToArchive.length,
    unrated: unratedCount
  };
}

function archiveDonGiaoHangByNgayXuat_(dateKey, archivedAt) {
  var orders = getAllDonGiaoHang_().filter(function (order) {
    return order.ngayXuat === dateKey;
  });
  var reviews = getReviewsByDate_(dateKey);
  var ratedMaDonSet = getRatedMaDonSet_(reviews);
  var rowsToArchive = [];
  var unratedCount = 0;

  orders.forEach(function (order) {
    var isRated = !!ratedMaDonSet[normalizeCode_(order.maDon)];
    if (!isRated) {
      unratedCount++;
    }
    var driver = findDriverByVehicle_(order.maXe);
    rowsToArchive.push([
      '',
      order.maDon,
      order.ngayXuat,
      order.maCuaHang,
      order.maXe,
      driver.maNV,
      driver.tenNV,
      '',
      '',
      '',
      '',
      '',
      '',
      isRated ? 'Đơn đã có đánh giá trong DanhGia' : 'Đơn chưa được cửa hàng đánh giá',
      '',
      '',
      'DON_GIAO',
      order.tenCuaHang,
      isRated ? 'DA_DANH_GIA' : 'CHUA_DANH_GIA',
      archivedAt
    ]);
  });

  appendArchiveRows_(rowsToArchive);
  return {
    total: rowsToArchive.length,
    unrated: unratedCount
  };
}

function deleteSheetRowsByNgayXuat_(sheetName, dateKey) {
  var sheet = getSheet_(sheetName);
  var data = getSheetData_(sheet);
  var rowIndexesToDelete = [];

  for (var i = 0; i < data.rows.length; i++) {
    var row = rowToObject_(data.headers, data.rows[i]);
    if (formatDateKey_(row.NgayXuat) === dateKey) {
      rowIndexesToDelete.push(i + 2);
    }
  }

  for (var j = rowIndexesToDelete.length - 1; j >= 0; j--) {
    sheet.deleteRow(rowIndexesToDelete[j]);
  }
  return rowIndexesToDelete.length;
}

function purgeDeviceLocksForMaDonSet_(maDonSet) {
  if (!maDonSet || !Object.keys(maDonSet).length) {
    return 0;
  }

  try {
    var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var data = getSheetData_(sheet);
    var rowIndexesToDelete = [];

    for (var i = 0; i < data.rows.length; i++) {
      var row = rowToObject_(data.headers, data.rows[i]);
      if (maDonSet[normalizeCode_(row.MaDon)]) {
        rowIndexesToDelete.push(i + 2);
      }
    }

    for (var j = rowIndexesToDelete.length - 1; j >= 0; j--) {
      sheet.deleteRow(rowIndexesToDelete[j]);
    }
    return rowIndexesToDelete.length;
  } catch (e) {
    return 0;
  }
}

function purgeLogForMaDonSet_(maDonSet) {
  if (!maDonSet || !Object.keys(maDonSet).length) {
    return;
  }

  try {
    var sheet = getSheet_(CONFIG.SHEETS.LOG);
    var data = getSheetData_(sheet);
    var rowIndexesToDelete = [];

    for (var i = 0; i < data.rows.length; i++) {
      var row = rowToObject_(data.headers, data.rows[i]);
      if (maDonSet[normalizeCode_(row.MaDon)]) {
        rowIndexesToDelete.push(i + 2);
      }
    }

    for (var j = rowIndexesToDelete.length - 1; j >= 0; j--) {
      sheet.deleteRow(rowIndexesToDelete[j]);
    }
  } catch (e) {
    // Log không bắt buộc
  }
}

function clearSheetDataRows_(sheetName) {
  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.deleteRows(2, lastRow - 1);
  }
}

function clearAllDeviceLock_() {
  try {
    var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
    var cleared = Math.max(0, sheet.getLastRow() - 1);
    clearSheetDataRows_(CONFIG.SHEETS.THIET_BI_LOCK);
    return cleared;
  } catch (e) {
    return 0;
  }
}

function clearAllLog_() {
  try {
    clearSheetDataRows_(CONFIG.SHEETS.LOG);
  } catch (e) {
    // Log không bắt buộc
  }
}

/**
 * Reset quyền quét thiết bị để test (không gửi mail, không archive).
 * Xóa DanhGia + ThietBiLock, tăng DEVICE_LOCK_EPOCH — giữ DonGiaoHang.
 */
function resetDeviceScanForTest_() {
  ensureThietBiLockHeaders_();

  var danhGiaSheet = getSheet_(CONFIG.SHEETS.DANH_GIA);
  var danhGiaCleared = Math.max(0, danhGiaSheet.getLastRow() - 1);
  clearSheetDataRows_(CONFIG.SHEETS.DANH_GIA);

  var deviceLocksCleared = clearAllDeviceLock_();
  var deviceLockEpoch = bumpDeviceLockEpoch_();

  logAction_({
    action: 'RESET_DEVICE_TEST',
    message: 'Reset thiết bị test: DanhGia=' + danhGiaCleared +
      ', ThietBiLock=' + deviceLocksCleared + ', epoch=' + deviceLockEpoch
  });

  return {
    danhGiaCleared: danhGiaCleared,
    deviceLocksCleared: deviceLocksCleared,
    deviceLockEpoch: deviceLockEpoch
  };
}

function menuResetDeviceScanForTest() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.alert(
    'Reset quyền quét thiết bị (TEST)',
    'Thao tác này sẽ:\n' +
      '• Xóa toàn bộ tab DanhGia\n' +
      '• Xóa toàn bộ tab ThietBiLock\n' +
      '• Tăng DEVICE_LOCK_EPOCH (điện thoại đồng bộ khi tải lại QR)\n\n' +
      'DonGiaoHang giữ nguyên — có thể quét lại cùng đơn để test.\n\n' +
      'Tiếp tục?',
    ui.ButtonSet.YES_NO
  );
  if (response !== ui.Button.YES) {
    return;
  }

  var stats = resetDeviceScanForTest_();
  ui.alert(
    'Đã reset quyền quét thiết bị.\n\n' +
      'DanhGia đã xóa: ' + stats.danhGiaCleared + ' dòng\n' +
      'ThietBiLock đã xóa: ' + stats.deviceLocksCleared + ' dòng\n' +
      'DEVICE_LOCK_EPOCH mới: ' + stats.deviceLockEpoch + '\n\n' +
      'Trên điện thoại: mở lại link QR (tải lại trang) để đồng bộ.'
  );
}

function ensureThietBiLockHeaders_() {
  var sheet = getSheet_(CONFIG.SHEETS.THIET_BI_LOCK);
  var headers = SHEET_HEADERS[CONFIG.SHEETS.THIET_BI_LOCK];
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var existing = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (value) {
    return String(value || '').trim();
  });
  var missing = headers.some(function (header) {
    return existing.indexOf(header) === -1;
  });

  if (existing.join('').trim() === '' || missing) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function setupSheets() {
  var ss = getSpreadsheet_();
  Object.keys(SHEET_HEADERS).forEach(function (sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    var headers = SHEET_HEADERS[sheetName];
    var existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    var needsHeader = existing.join('').trim() === '';
    if (needsHeader) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  });

  var configSheet = ss.getSheetByName(CONFIG.SHEETS.CONFIG);
  if (configSheet.getLastRow() < 2) {
    configSheet.getRange(2, 1, DEFAULT_CONFIG.length, 3).setValues(DEFAULT_CONFIG);
  } else {
    var existingKeys = getSheetData_(configSheet).rows.map(function (row) {
      return String(row[0] || '').trim();
    });
    DEFAULT_CONFIG.forEach(function (row) {
      if (existingKeys.indexOf(row[0]) === -1) {
        configSheet.appendRow(row);
      }
    });
  }

  ensureArchiveSheetHeaders_();
  ensureThietBiLockHeaders_();
  SpreadsheetApp.getUi().alert('Đã khởi tạo cấu trúc sheet thành công!');
}
