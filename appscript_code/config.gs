/**
 * Cấu hình hệ thống chấm điểm chất lượng giao hàng
 */
var CONFIG = {
  SHEETS: {
    DON_GIAO_HANG: 'DonGiaoHang',
    PHAN_CONG_TAI_XE: 'PhanCongTaiXe',
    DANH_GIA: 'DanhGia',
    DANH_GIA_LUU_TRU: 'DanhGia_LuuTru',
    THIET_BI_LOCK: 'ThietBiLock',
    CONFIG: 'Config',
    LOG: 'Log'
  },
  CRITERIA: [
    { key: 'dungGio', label: 'Đúng giờ', max: 20 },
    { key: 'thaiDo', label: 'Thái độ lịch sự', max: 30 },
    { key: 'quyTrinh', label: 'Tuân thủ quy trình', max: 20 },
    { key: 'baoQuan', label: 'Bảo quản hàng hóa', max: 20 },
    { key: 'suCo', label: 'Xử lý sự cố', max: 10 }
  ],
  TOTAL_MAX: 100,
  DEFAULT_LOW_SCORE_THRESHOLD: 70,
  DEFAULT_REPORT_HOUR: 8,
  DEFAULT_REPORT_MINUTE: 0,
  COMPANY_NAME: 'MiniStop - Đánh giá giao hàng'
};

var SHEET_HEADERS = {
  DonGiaoHang: ['MaDon', 'NgayXuat', 'MaCuaHang', 'TenCuaHang', 'MaXe', 'TrangThai'],
  PhanCongTaiXe: ['MaXe', 'MaNV', 'TenNV', 'SDT'],
  DanhGia: [
    'Timestamp', 'MaDon', 'NgayXuat', 'MaCuaHang', 'MaXe', 'MaNV', 'TenNV',
    'DiemDungGio', 'DiemThaiDo', 'DiemQuyTrinh', 'DiemBaoQuan', 'DiemSuCo',
    'TongDiem', 'GopY', 'DeviceId', 'IP'
  ],
  Config: ['Key', 'Value', 'MoTa'],
  DanhGia_LuuTru: [
    'Timestamp', 'MaDon', 'NgayXuat', 'MaCuaHang', 'MaXe', 'MaNV', 'TenNV',
    'DiemDungGio', 'DiemThaiDo', 'DiemQuyTrinh', 'DiemBaoQuan', 'DiemSuCo',
    'TongDiem', 'GopY', 'DeviceId', 'IP', 'LoaiBanGhi', 'TenCuaHang', 'TrangThaiDon', 'ArchivedAt'
  ],
  ThietBiLock: ['DeviceId', 'MaDon', 'NgayDanhGia', 'Timestamp', 'IP', 'LockEpoch'],
  Log: ['Timestamp', 'MaDon', 'MaCuaHang', 'MaXe', 'DeviceId', 'IP', 'Action', 'Message']
};

var DEFAULT_CONFIG = [
  ['REPORT_EMAILS', 'admin@company.com', 'Nhiều email: phân cách bằng dấu phẩy, chấm phẩy hoặc xuống dòng'],
  ['REPORT_HOUR', '8', 'Giờ gửi báo cáo hàng ngày (0-23), theo múi giờ Asia/Ho_Chi_Minh'],
  ['REPORT_MINUTE', '0', 'Phút gửi báo cáo (0-59), dùng cùng REPORT_HOUR'],
  ['LOW_SCORE_THRESHOLD', '70', 'Ngưỡng điểm thấp để cảnh báo trong báo cáo'],
  ['WEB_APP_URL', '', 'URL Web App sau khi deploy (dùng cho VBA sinh QR)'],
  ['API_KEY', '', 'API key bảo mật cho upload từ VBA (để trống = không kiểm tra)'],
  ['RESET_AFTER_REPORT', 'true', 'Sau báo cáo: lưu trữ và xóa các dòng DanhGia + DonGiaoHang có NgayXuat cũ nhất (khi đã có ≥1 đánh giá); tăng DEVICE_LOCK_EPOCH'],
  ['DEVICE_LOCK_EPOCH', '0', 'Số phiên khóa thiết bị (0,1,2...) — tự +1 khi reset; điện thoại đồng bộ để mở lại quyền quét'],
  ['MAX_RATINGS_PER_DEVICE', '2', 'Số đơn khác nhau tối đa mỗi thiết bị tại 1 cửa hàng trong 1 chu kỳ (vd: 1 đông + 1 mát)']
];
