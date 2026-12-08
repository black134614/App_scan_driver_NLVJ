/**
 * Quản lý trigger báo cáo tự động
 * Múi giờ: Project Settings / appsscript.json -> Asia/Ho_Chi_Minh
 */

function getReportScheduleFromConfig_() {
  var hour = Number(getConfigValue_('REPORT_HOUR', CONFIG.DEFAULT_REPORT_HOUR));
  var minute = Number(getConfigValue_('REPORT_MINUTE', CONFIG.DEFAULT_REPORT_MINUTE));

  if (isNaN(hour) || hour < 0 || hour > 23) {
    hour = CONFIG.DEFAULT_REPORT_HOUR;
  }
  if (isNaN(minute) || minute < 0 || minute > 59) {
    minute = CONFIG.DEFAULT_REPORT_MINUTE;
  }

  return { hour: hour, minute: minute };
}

function deleteTriggersByHandler_(handlerName) {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function showTriggerInfo() {
  var tz = Session.getScriptTimeZone();
  var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
  var schedule = getReportScheduleFromConfig_();
  var triggers = ScriptApp.getProjectTriggers();

  var lines = [
    '=== THÔNG TIN TRIGGER ===',
    'Múi giờ project: ' + tz,
    'Giờ hiện tại (theo project): ' + now,
    'Cấu hình báo cáo: ' + pad2_(schedule.hour) + ':' + pad2_(schedule.minute),
    '',
    'Triggers đang hoạt động (' + triggers.length + '):'
  ];

  if (triggers.length === 0) {
    lines.push('(chưa có trigger nào)');
  } else {
    triggers.forEach(function (trigger, index) {
      lines.push((index + 1) + '. ' + trigger.getHandlerFunction() +
        ' | loại: ' + trigger.getEventType());
    });
  }

  lines.push('');
  lines.push('Lưu ý: atHour chạy trong khoảng ~1h (vd 15:00-16:00).');
  lines.push('Dùng nearMinute để chỉ định phút cụ thể.');

  SpreadsheetApp.getUi().alert(lines.join('\n'));
}

function setupDailyTrigger() {
  deleteTriggersByHandler_('sendDailyReport');

  var schedule = getReportScheduleFromConfig_();

  ScriptApp.newTrigger('sendDailyReport')
    .timeBased()
    .everyDays(1)
    .atHour(schedule.hour)
    .nearMinute(schedule.minute)
    .create();

  SpreadsheetApp.getUi().alert(
    'Đã cài trigger báo cáo hàng ngày.\n\n' +
    'Múi giờ: ' + Session.getScriptTimeZone() + '\n' +
    'Chạy lúc: ' + pad2_(schedule.hour) + ':' + pad2_(schedule.minute) + ' (mỗi ngày)\n\n' +
    'Sau khi đổi REPORT_HOUR / REPORT_MINUTE trong Config, chạy lại menu này.'
  );
}

/**
 * Test trigger: chạy sendTestDailyReport sau N phút (không reset dữ liệu)
 */
function setupTestReportAfterMinutes() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt(
    'Test trigger — sau X phút',
    'Nhập số phút (vd: 2 = chạy sau 2 phút).\nGiờ project: ' +
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm:ss'),
    ui.ButtonSet.OK_CANCEL
  );

  if (response.getSelectedButton() !== ui.Button.OK) {
    return;
  }

  var minutes = Number(String(response.getResponseText()).trim());
  if (isNaN(minutes) || minutes < 1 || minutes > 1440) {
    ui.alert('Vui lòng nhập số phút từ 1 đến 1440.');
    return;
  }

  deleteTriggersByHandler_('sendTestDailyReport');

  ScriptApp.newTrigger('sendTestDailyReport')
    .timeBased()
    .after(minutes * 60 * 1000)
    .create();

  var runAt = new Date(Date.now() + minutes * 60 * 1000);
  var runAtStr = Utilities.formatDate(runAt, Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss');

  ui.alert(
    'Đã cài trigger TEST.\n\n' +
    'Hàm: sendTestDailyReport (email [TEST], không reset)\n' +
    'Chạy sau: ' + minutes + ' phút\n' +
    'Dự kiến: ' + runAtStr + '\n' +
    'Múi giờ: ' + Session.getScriptTimeZone()
  );
}

/**
 * Test trigger: chạy sendTestDailyReport vào HH:mm hôm nay (múi giờ project)
 */
function setupTestReportAtTime() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt(
    'Test trigger — giờ:phút hôm nay',
    'Nhập HH:mm (24h). Ví dụ: 15:05\nMúi giờ project: ' + Session.getScriptTimeZone(),
    ui.ButtonSet.OK_CANCEL
  );

  if (response.getSelectedButton() !== ui.Button.OK) {
    return;
  }

  var parts = String(response.getResponseText()).trim().split(':');
  if (parts.length !== 2) {
    ui.alert('Định dạng không đúng. Vui lòng nhập HH:mm (vd: 15:05).');
    return;
  }

  var hour = Number(parts[0]);
  var minute = Number(parts[1]);
  if (isNaN(hour) || isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    ui.alert('Giờ/phút không hợp lệ.');
    return;
  }

  var tz = Session.getScriptTimeZone();
  var now = new Date();
  var target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  if (target.getTime() <= now.getTime()) {
    ui.alert(
      'Thời gian ' + pad2_(hour) + ':' + pad2_(minute) + ' đã qua.\n' +
      'Giờ hiện tại: ' + Utilities.formatDate(now, tz, 'HH:mm:ss') + '\n\n' +
      'Dùng menu "Test trigger — sau X phút" thay thế.'
    );
    return;
  }

  var delayMs = target.getTime() - now.getTime();
  var delayMinutes = Math.ceil(delayMs / 60000);

  deleteTriggersByHandler_('sendTestDailyReport');

  ScriptApp.newTrigger('sendTestDailyReport')
    .timeBased()
    .after(delayMs)
    .create();

  ui.alert(
    'Đã cài trigger TEST.\n\n' +
    'Chạy lúc: ' + Utilities.formatDate(target, tz, 'dd/MM/yyyy HH:mm:ss') + '\n' +
    '(còn ~' + delayMinutes + ' phút)\n' +
    'Múi giờ: ' + tz
  );
}

function deleteAllReportTriggers() {
  deleteTriggersByHandler_('sendDailyReport');
  deleteTriggersByHandler_('sendTestDailyReport');
  SpreadsheetApp.getUi().alert('Đã xóa tất cả trigger báo cáo (daily + test).');
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}
