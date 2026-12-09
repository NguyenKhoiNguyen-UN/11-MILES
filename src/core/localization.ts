export type AppLanguage = 'vi' | 'en';

export type SubtitleSize = 'small' | 'medium' | 'large';

export function normalizeAppLanguage(value: unknown): AppLanguage {
  return value === 'en' ? 'en' : 'vi';
}

export function normalizeSubtitleSize(value: unknown): SubtitleSize {
  if (value === 'small' || value === 'large') return value;
  return 'medium';
}

export interface UiCopy {
  menu: {
    subtitle: string;
    startStory: string;
    continueStory: string;
    settings: string;
    controls: string;
    credits: string;
    contentNoticeTitle: string;
    contentNoticeBody: string;
    soundOn: string;
    soundMuted: string;
    languageLabel: string;
    checkpointBadge: string;
    storyTagline: string;
  };
  pause: {
    title: string;
    subtitle: string;
    resume: string;
    controls: string;
    settings: string;
    recoverVehicle: string;
    restartStory: string;
    mainMenu: string;
    confirmRestartTitle: string;
    confirmRestartBody: string;
    confirmMenuTitle: string;
    confirmMenuBody: string;
    confirmYes: string;
    confirmCancel: string;
    reasonBlur: string;
    reasonVisibility: string;
    reasonUser: string;
    recoveryUnavailable: string;
    recoverySuccess: string;
  };
  hud: {
    routeProgressPrefix: string;
    finalStretchLabel: string;
    mileLabel: (mile: number) => string;
    pointerLockHint: string;
    pointerLockFallbackHint: string;
    clickToLook: string;
    skipCinematic: string;
    autopilotActive: string;
  };
  controls: {
    title: string;
    subtitle: string;
    restoreDefaults: string;
    close: string;
    pressAnyKey: string;
    cancelCapture: string;
    conflictWarning: (otherActionLabel: string) => string;
    categories: {
      driving: string;
      cabin: string;
      general: string;
    };
    actions: {
      accelerate: string;
      brake: string;
      steerLeft: string;
      steerRight: string;
      handbrake: string;
      interact: string;
      headlights: string;
      highBeams: string;
      heater: string;
      radio: string;
      wipers: string;
      doorsLocked: string;
      shiftUp: string;
      shiftDown: string;
      inventory: string;
      pause: string;
      mute: string;
      skipCinematic: string;
    };
  };
  settings: {
    title: string;
    close: string;
    openControls: string;
    language: string;
    subtitleSize: string;
    subtitleSmall: string;
    subtitleMedium: string;
    subtitleLarge: string;
    reducedMotion: string;
    disableFlashing: string;
    brightnessGamma: string;
    highContrastPrompts: string;
    showRouteProgressText: string;
    mouseSensitivity: string;
    invertLookY: string;
  };
  ending: {
    finalDestinationBadge: string;
    epilogueBadge: string;
    creditsTitle: string;
    creditsSubtitle: string;
    skipToCredits: string;
    skipToResults: string;
    viewCredits: string;
    resultsEyebrow: string;
    resultsTitle: string;
    resultsSubtitle: string;
    resultsBody: string;
    distanceLabel: string;
    fuelRemainingLabel: string;
    durationLabel: string;
    seedLabel: string;
    replayStory: string;
    returnToMenu: string;
    failedTitle: string;
    failedDefaultReason: string;
    retryStory: string;
  };
  mobile: {
    steerLeft: string;
    steerRight: string;
    gas: string;
    brake: string;
    interact: string;
    lights: string;
    lookPadHint: string;
  };
}

const VI_COPY: UiCopy = {
  menu: {
    subtitle: 'CHẾ ĐỘ CỐT TRUYỆN · THÁNG 10 NĂM 2013',
    startStory: 'BẮT ĐẦU CỐT TRUYỆN',
    continueStory: 'TIẾP TỤC HÀNH TRÌNH',
    settings: 'CÀI ĐẶT',
    controls: 'ĐIỀU KHIỂN',
    credits: 'GHI CÔNG',
    contentNoticeTitle: 'LƯU Ý NỘI DUNG',
    contentNoticeBody:
      'Trò chơi kinh dị tâm lý giả tưởng có cảnh tối, hiệu ứng băng VHS, nhiễu hình nhẹ và âm thanh căng thẳng. Bạn có thể bật Giảm Hiệu Ứng, Tắt Nhấp Nháy hoặc Phụ Đề trong Cài Đặt.',
    soundOn: 'ÂM THANH: BẬT',
    soundMuted: 'ÂM THANH: TẮT',
    languageLabel: 'NGÔN NGỮ',
    checkpointBadge: 'ĐIỂM LƯU HỢP LỆ',
    storyTagline: 'Daniel Miller · Volvo 240 · 11 Dặm Đường Rừng Khuya',
  },
  pause: {
    title: 'TẠM DỪNG',
    subtitle: 'MÔ PHỎNG VÀ ÂM THANH ĐÃ ĐƯỢC GIỮ NGUYÊN',
    resume: 'TIẾP TỤC',
    controls: 'ĐIỀU KHIỂN & PHÍM BẤM',
    settings: 'CÀI ĐẶT',
    recoverVehicle: 'KHÔI PHỤC XE VỀ MẶT ĐƯỜNG',
    restartStory: 'CHƠI LẠI CỐT TRUYỆN',
    mainMenu: 'VỀ MÀN HÌNH CHÍNH',
    confirmRestartTitle: 'XÁC NHẬN CHƠI LẠI?',
    confirmRestartBody:
      'Tiến trình hiện tại sẽ bị xóa và bắt đầu lại hành trình của Daniel Miller với bản đồ mới.',
    confirmMenuTitle: 'VỀ MÀN HÌNH CHÍNH?',
    confirmMenuBody: 'Phiên chơi hiện tại chưa hoàn tất sẽ kết thúc khi trở về màn hình chính.',
    confirmYes: 'XÁC NHẬN',
    confirmCancel: 'HỦY',
    reasonBlur: 'Tự động tạm dừng khi cửa sổ mất tiêu điểm.',
    reasonVisibility: 'Tự động tạm dừng khi chuyển tab trình duyệt.',
    reasonUser: 'Đang tạm dừng.',
    recoveryUnavailable: 'Chỉ có thể khôi phục xe khi đang trực tiếp cầm lái.',
    recoverySuccess: 'Đã đưa Volvo 240 trở lại làn đường an toàn.',
  },
  hud: {
    routeProgressPrefix: 'TIẾN ĐỘ',
    finalStretchLabel: 'Đoạn Đường Cuối',
    mileLabel: (mile: number) => (mile >= 12 ? 'Đoạn Đường Cuối' : `Dặm ${Math.max(1, Math.min(11, mile))}`),
    pointerLockHint: 'Nhấp vào màn hình để khóa chuột xoay góc nhìn · ESC để tạm dừng',
    pointerLockFallbackHint: 'Chế độ kéo chuột để nhìn (Pointer Lock không khả dụng)',
    clickToLook: 'NHẤP ĐỂ XOAY GÓC NHÌN',
    skipCinematic: 'BỎ QUA ĐOẠN PHIM',
    autopilotActive: 'GIỮ NGUYÊN TRONG XE — TỰ ĐỘNG ĐIỀU KHIỂN ĐOẠN CẮT CẢNH',
  },
  controls: {
    title: 'ĐIỀU KHIỂN & TÙY CHỈNH PHÍM',
    subtitle: 'Chọn một thao tác rồi nhấn phím mới để đổi. ESC để hủy chọn phím.',
    restoreDefaults: 'KHÔI PHỤC MẶC ĐỊNH',
    close: 'ĐÓNG',
    pressAnyKey: 'NHẤN PHÍM MỚI...',
    cancelCapture: 'Hủy',
    conflictWarning: (other) => `Phím này đã được gán cho "${other}" và sẽ bị trùng.`,
    categories: {
      driving: 'LÁI XE & DI CHUYỂN',
      cabin: 'NỘI THẤT VOLVO 240',
      general: 'HỆ THỐNG & CẮT CẢNH',
    },
    actions: {
      accelerate: 'Ga / Tiến tới',
      brake: 'Phanh / Lùi lại',
      steerLeft: 'Đánh lái trái / Sang trái',
      steerRight: 'Đánh lái phải / Sang phải',
      handbrake: 'Phanh tay',
      interact: 'Tương tác',
      headlights: 'Đèn pha (Bật/Tắt)',
      highBeams: 'Đèn chiếu xa',
      heater: 'Sưởi cabin',
      radio: 'Radio',
      wipers: 'Gạt mưa',
      doorsLocked: 'Chốt cửa xe',
      shiftUp: 'Lên số (số sàn)',
      shiftDown: 'Xuống số (số sàn)',
      inventory: 'Đồ mang theo',
      pause: 'Tạm dừng',
      mute: 'Tắt / Mở âm thanh',
      skipCinematic: 'Bỏ qua đoạn cắt cảnh',
    },
  },
  settings: {
    title: 'CÀI ĐẶT & HỖ TRỢ TRUY CẬP',
    close: 'ĐÓNG',
    openControls: 'TÙY CHỈNH PHÍM BẤM',
    language: 'Ngôn ngữ giao diện',
    subtitleSize: 'Cỡ chữ phụ đề',
    subtitleSmall: 'Nhỏ',
    subtitleMedium: 'Vừa',
    subtitleLarge: 'Lớn',
    reducedMotion: 'Giảm chuyển động (Reduced Motion)',
    disableFlashing: 'Tắt nhấp nháy / chớp sáng',
    brightnessGamma: 'Độ sáng / Gamma',
    highContrastPrompts: 'Gợi ý tương tác độ tương phản cao',
    showRouteProgressText: 'Hiện dòng tiến độ tuyến đường (tắt mặc định)',
    mouseSensitivity: 'Độ nhạy chuột xoay góc nhìn',
    invertLookY: 'Đảo ngược trục nhìn dọc (Invert Y)',
  },
  ending: {
    finalDestinationBadge: 'ĐOẠN ĐƯỜNG CUỐI · KẾT THÚC HÀNH TRÌNH',
    epilogueBadge: 'PHẦN KẾT · THÁNG 10 NĂM 2013',
    creditsTitle: '11 MILES',
    creditsSubtitle: '11 Dặm Đường · Câu Chuyện Của Daniel Miller',
    skipToCredits: 'BỎ QUA ĐẾN GHI CÔNG',
    skipToResults: 'BỎ QUA ĐẾN TỔNG KẾT',
    viewCredits: 'XEM GHI CÔNG',
    resultsEyebrow: 'HOÀN THÀNH CHẾ ĐỘ CỐT TRUYỆN · THÁNG 10/2013',
    resultsTitle: 'BÌNH MINH TRỞ LẠI',
    resultsSubtitle: 'Daniel Miller đã đi hết 11 dặm đường rừng và Đoạn Đường Cuối.',
    resultsBody:
      'Chiếc Volvo 240 trở về trước hiên nhà trong ánh sáng xám lạnh của buổi sáng tháng Mười. Mọi chuyện phía sau hàng thông đã khép lại, nhưng dư âm của đêm qua vẫn còn đọng lại.',
    distanceLabel: 'QUÃNG ĐƯỜNG ĐÃ ĐI',
    fuelRemainingLabel: 'NHIÊN LIỆU CÒN LẠI',
    durationLabel: 'THỜI GIAN HÀNH TRÌNH',
    seedLabel: 'MÃ TUYẾN ĐƯỜNG',
    replayStory: 'CHƠI LẠI CỐT TRUYỆN',
    returnToMenu: 'VỀ MÀN HÌNH CHÍNH',
    failedTitle: 'HÀNH TRÌNH DỪNG LẠI',
    failedDefaultReason: 'Chiếc Volvo 240 không thể tiếp tục chặng đường đêm nay.',
    retryStory: 'THỬ LẠI TỪ ĐẦU',
  },
  mobile: {
    steerLeft: 'TRÁI',
    steerRight: 'PHẢI',
    gas: 'GA',
    brake: 'PHANH',
    interact: 'DÙNG',
    lights: 'ĐÈN',
    lookPadHint: 'VUỐT ĐỂ NHÌN',
  },
};

const EN_COPY: UiCopy = {
  menu: {
    subtitle: 'STORY MODE · OCTOBER 2013',
    startStory: 'START STORY',
    continueStory: 'CONTINUE JOURNEY',
    settings: 'SETTINGS',
    controls: 'CONTROLS',
    credits: 'CREDITS',
    contentNoticeTitle: 'CONTENT NOTICE',
    contentNoticeBody:
      'A fictional psychological horror driving story featuring dark forest roads, VHS artifacts, subtle flicker, and tense audio. Reduced Effects, Disable Flashing, and Subtitles are available in Settings.',
    soundOn: 'AUDIO: ON',
    soundMuted: 'AUDIO: MUTED',
    languageLabel: 'LANGUAGE',
    checkpointBadge: 'VALID CHECKPOINT',
    storyTagline: 'Daniel Miller · Volvo 240 · Eleven Miles of Night Timber',
  },
  pause: {
    title: 'PAUSED',
    subtitle: 'SIMULATION AND AUDIO CLOCK HELD',
    resume: 'RESUME',
    controls: 'CONTROLS & KEYBINDS',
    settings: 'SETTINGS',
    recoverVehicle: 'RECOVER VEHICLE TO ROAD',
    restartStory: 'RESTART STORY',
    mainMenu: 'MAIN MENU',
    confirmRestartTitle: 'RESTART STORY?',
    confirmRestartBody:
      'Current progress will be cleared and Daniel Miller’s journey will restart with a fresh route seed.',
    confirmMenuTitle: 'RETURN TO MAIN MENU?',
    confirmMenuBody: 'Your active session will close when returning to the main menu.',
    confirmYes: 'CONFIRM',
    confirmCancel: 'CANCEL',
    reasonBlur: 'Paused automatically because the window lost focus.',
    reasonVisibility: 'Paused automatically when switching browser tabs.',
    reasonUser: 'Game paused.',
    recoveryUnavailable: 'Vehicle recovery is only available during active driving.',
    recoverySuccess: 'Volvo 240 returned safely to the road surface.',
  },
  hud: {
    routeProgressPrefix: 'PROGRESS',
    finalStretchLabel: 'Final Stretch',
    mileLabel: (mile: number) => (mile >= 12 ? 'Final Stretch' : `Mile ${Math.max(1, Math.min(11, mile))}`),
    pointerLockHint: 'Click viewport to lock mouse look · ESC to pause',
    pointerLockFallbackHint: 'Drag-to-look active (Pointer Lock unavailable)',
    clickToLook: 'CLICK TO LOOK AROUND',
    skipCinematic: 'SKIP CINEMATIC',
    autopilotActive: 'REMAIN INSIDE CABIN — CINEMATIC AUTOPILOT ACTIVE',
  },
  controls: {
    title: 'CONTROLS & KEY REMAPPING',
    subtitle: 'Select an action and press any key to rebind. Press ESC to cancel capture.',
    restoreDefaults: 'RESTORE DEFAULTS',
    close: 'CLOSE',
    pressAnyKey: 'PRESS ANY KEY...',
    cancelCapture: 'Cancel',
    conflictWarning: (other) => `Already assigned to "${other}" — conflict detected.`,
    categories: {
      driving: 'DRIVING & MOVEMENT',
      cabin: 'VOLVO 240 CABIN',
      general: 'SYSTEM & CINEMATICS',
    },
    actions: {
      accelerate: 'Accelerate / Move Forward',
      brake: 'Brake / Reverse',
      steerLeft: 'Steer Left / Move Left',
      steerRight: 'Steer Right / Move Right',
      handbrake: 'Handbrake',
      interact: 'Interact',
      headlights: 'Headlights (Toggle)',
      highBeams: 'High Beams',
      heater: 'Cabin Heater',
      radio: 'Radio',
      wipers: 'Windshield Wipers',
      doorsLocked: 'Door Locks',
      shiftUp: 'Shift Up (Manual)',
      shiftDown: 'Shift Down (Manual)',
      inventory: 'Inventory',
      pause: 'Pause',
      mute: 'Mute / Unmute Audio',
      skipCinematic: 'Skip Cinematic',
    },
  },
  settings: {
    title: 'SETTINGS & ACCESSIBILITY',
    close: 'CLOSE',
    openControls: 'REMAP CONTROLS',
    language: 'Interface Language',
    subtitleSize: 'Subtitle Size',
    subtitleSmall: 'Small',
    subtitleMedium: 'Medium',
    subtitleLarge: 'Large',
    reducedMotion: 'Reduced Motion',
    disableFlashing: 'Disable Flashing / Strobes',
    brightnessGamma: 'Brightness / Gamma',
    highContrastPrompts: 'High-Contrast Interaction Prompts',
    showRouteProgressText: 'Show Route Progress Text (Off by Default)',
    mouseSensitivity: 'Mouse Look Sensitivity',
    invertLookY: 'Invert Vertical Look (Y)',
  },
  ending: {
    finalDestinationBadge: 'FINAL STRETCH · END OF THE ROAD',
    epilogueBadge: 'EPILOGUE · OCTOBER 2013',
    creditsTitle: '11 MILES',
    creditsSubtitle: 'Daniel Miller · Story Mode',
    skipToCredits: 'SKIP TO CREDITS',
    skipToResults: 'SKIP TO SUMMARY',
    viewCredits: 'VIEW CREDITS',
    resultsEyebrow: 'STORY MODE COMPLETE · OCTOBER 2013',
    resultsTitle: 'MORNING RETURNS',
    resultsSubtitle: 'Daniel Miller survived the eleven forest miles and the Final Stretch.',
    resultsBody:
      'The Volvo 240 sits in the pale October driveway light. Whatever waited beyond the tree line stays behind him—though the silence feels faintly changed.',
    distanceLabel: 'DISTANCE TRAVELED',
    fuelRemainingLabel: 'FUEL REMAINING',
    durationLabel: 'JOURNEY DURATION',
    seedLabel: 'ROUTE SEED',
    replayStory: 'REPLAY STORY',
    returnToMenu: 'MAIN MENU',
    failedTitle: 'JOURNEY ENDED',
    failedDefaultReason: 'The Volvo 240 could not finish the forest road tonight.',
    retryStory: 'RESTART STORY',
  },
  mobile: {
    steerLeft: 'LEFT',
    steerRight: 'RIGHT',
    gas: 'GAS',
    brake: 'BRAKE',
    interact: 'USE',
    lights: 'LIGHTS',
    lookPadHint: 'DRAG TO LOOK',
  },
};

export function getUiCopy(language: AppLanguage): UiCopy {
  return language === 'en' ? EN_COPY : VI_COPY;
}

/**
 * Formats mile/segment label strictly prohibiting "Mile 12" in player-facing text.
 */
export function formatRouteSegmentLabel(mileIndex: number, language: AppLanguage): string {
  const copy = getUiCopy(language);
  if (mileIndex >= 12) return copy.hud.finalStretchLabel;
  if (mileIndex <= 0) return language === 'en' ? 'Preparation' : 'Chuẩn Bị';
  return copy.hud.mileLabel(mileIndex);
}
