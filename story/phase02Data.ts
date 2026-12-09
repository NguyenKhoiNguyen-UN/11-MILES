export type PrepItemId =
  | 'car_keys'
  | 'wallet'
  | 'narrative_notes'
  | 'flashlight'
  | 'spare_batteries'
  | 'water_bottle'
  | 'jacket'
  | 'family_photo';

export type VehicleStorageSlot =
  | 'ignition'
  | 'glovebox'
  | 'center_tray'
  | 'passenger_seat'
  | 'trunk';

export interface PrepItemDefinition {
  id: PrepItemId;
  nameEn: string;
  nameVi: string;
  mandatory: boolean;
  defaultSlot: VehicleStorageSlot;
  location: 'carried_from_opening' | 'house_desk' | 'garage_shelf' | 'house_kitchen' | 'house_bedroom' | 'convenience_store';
  priceUsd: number; // 0 when already owned at home
  descriptionEn: string;
  descriptionVi: string;
}

export const DANIEL_PROFILE = {
  fullName: 'Daniel Miller',
  age: 32,
  formerOccupation: 'Factory Worker',
  monthsUnemployed: 4,
  dateLabel: 'October 2013',
  debtUsd: 28450,
  startingCashUsd: 47.5,
  fuelCapacityL: 60,
  initialFuelL: 20,
  fuelPricePerL: 0.9,
} as const;

export const PREP_ITEMS: readonly PrepItemDefinition[] = [
  {
    id: 'car_keys',
    nameEn: 'Car Keys',
    nameVi: 'Chìa khóa xe',
    mandatory: true,
    defaultSlot: 'ignition',
    location: 'carried_from_opening',
    priceUsd: 0,
    descriptionEn: 'Worn brass ignition key for the old moss-green sedan.',
    descriptionVi: 'Chìa khóa đồng đã mòn của chiếc sedan xanh rêu cũ.',
  },
  {
    id: 'wallet',
    nameEn: 'Wallet ($47.50)',
    nameVi: 'Ví tiền ($47.50)',
    mandatory: true,
    defaultSlot: 'center_tray',
    location: 'house_desk',
    priceUsd: 0,
    descriptionEn: 'Contains $47.50 in crumpled bills and a bank overdraft slip.',
    descriptionVi: 'Chứa $47.50 tiền mặt nhàu nát và biên lai báo thấu chi ngân hàng.',
  },
  {
    id: 'narrative_notes',
    nameEn: 'Handwritten Notes',
    nameVi: 'Ghi chú cá nhân',
    mandatory: true,
    defaultSlot: 'glovebox',
    location: 'house_desk',
    priceUsd: 0,
    descriptionEn: 'Daniel’s personal notes reflecting on the urban legend from the archived forum.',
    descriptionVi: 'Ghi chép cá nhân của Daniel về truyền thuyết hư cấu trên diễn đàn cũ.',
  },
  {
    id: 'flashlight',
    nameEn: 'Heavy Flashlight',
    nameVi: 'Đèn pin cầm tay',
    mandatory: false,
    defaultSlot: 'glovebox',
    location: 'garage_shelf',
    priceUsd: 0,
    descriptionEn: 'Dented aluminum flashlight kept on the garage workbench.',
    descriptionVi: 'Đèn pin vỏ nhôm cũ đặt trên kệ đồ nghề trong garage.',
  },
  {
    id: 'spare_batteries',
    nameEn: 'Spare Batteries',
    nameVi: 'Pin dự phòng',
    mandatory: false,
    defaultSlot: 'glovebox',
    location: 'convenience_store',
    priceUsd: 3.5,
    descriptionEn: 'Two D-cell batteries from Pinecrest Mart.',
    descriptionVi: 'Một vỉ pin dự phòng mua tại cửa hàng Pinecrest Mart.',
  },
  {
    id: 'water_bottle',
    nameEn: 'Bottled Water',
    nameVi: 'Nước uống',
    mandatory: false,
    defaultSlot: 'center_tray',
    location: 'house_kitchen',
    priceUsd: 0,
    descriptionEn: 'A half-liter bottle of water for a long night drive.',
    descriptionVi: 'Chai nước lọc mang theo cho chuyến lái xe đêm dài.',
  },
  {
    id: 'jacket',
    nameEn: 'Work Jacket',
    nameVi: 'Áo khoác dày',
    mandatory: false,
    defaultSlot: 'passenger_seat',
    location: 'house_bedroom',
    priceUsd: 0,
    descriptionEn: 'Heavy lined canvas factory jacket for cold October air.',
    descriptionVi: 'Chiếc áo khoác vải dày từ nhà máy cũ giúp giữ ấm trong đêm tháng 10.',
  },
  {
    id: 'family_photo',
    nameEn: 'Family Photograph',
    nameVi: 'Ảnh gia đình',
    mandatory: false,
    defaultSlot: 'center_tray',
    location: 'house_desk',
    priceUsd: 0,
    descriptionEn: 'A faded photograph reminding Daniel what an ordinary life felt like.',
    descriptionVi: 'Bức ảnh cũ gợi nhắc Daniel về những ngày bình yên trước đây.',
  },
];

export function getPrepItemDef(id: PrepItemId): PrepItemDefinition {
  const found = PREP_ITEMS.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Unknown prep item: ${id}`);
  }
  return found;
}

export interface InspectableLore {
  id: string;
  titleEn: string;
  titleVi: string;
  bodyEn: string;
  bodyVi: string;
}

export const INSPECTABLE_LORE: Record<string, InspectableLore> = {
  overdue_bills: {
    id: 'overdue_bills',
    titleEn: 'Final Notice — Past Due ($28,450)',
    titleVi: 'Thông báo quá hạn — Tổng nợ $28,450',
    bodyEn:
      'Four months after the plant layoffs, mortgage arrears, utility notices, and medical balances have reached $28,450. Available checking balance: $47.50.',
    bodyVi:
      'Bốn tháng sau đợt sa thải ở nhà máy, tiền trả góp nhà, hóa đơn điện nước và nợ y tế đã chạm mốc $28,450. Số dư tài khoản còn lại: $47.50.',
  },
  computer_forum: {
    id: 'computer_forum',
    titleEn: 'Archived Forum — Thread #409',
    titleVi: 'Diễn đàn lưu trữ — Chủ đề #409',
    bodyEn:
      'An old 2013 message board thread describing a fictional county-line rumor: an impossible forest stretch that supposedly appears on rainy October nights for people with nowhere left to turn.',
    bodyVi:
      'Một bài đăng năm 2013 kể về lời đồn hư cấu: một đoạn đường rừng không có trên bản đồ đôi khi xuất hiện vào những đêm mưa tháng 10 trước những người bế tắc.',
  },
  attendant_dialogue: {
    id: 'attendant_dialogue',
    titleEn: 'Night Attendant — Pinecrest Fuel & Mart',
    titleVi: 'Nhân viên ca đêm — Trạm xăng Pinecrest',
    bodyEn:
      '"Rough night to head past the county line, pal. Folks around here swap stories about the old timber stretch beyond the ridge—say the fog makes your radio act strange. Fill up well and stay safe out there."',
    bodyVi:
      '"Đêm mưa thế này mà anh còn đi qua ranh hạt sao? Dân quanh đây hay đồn đoạn đường rừng cũ sau dốc sương dày lắm, sóng radio hay nhiễu loạn. Anh cứ đổ đầy bình rồi đi cẩn thận nhé."',
  },
};
