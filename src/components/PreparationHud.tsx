import React from 'react';
import {
  Briefcase,
  Camera,
  Car,
  Compass,
  Fuel,
  Lock,
  Pause,
  Settings,
  X,
} from 'lucide-react';
import type { ActiveInteractablePrompt } from '../core/engineFacade';
import {
  PREP_ITEMS,
  type InspectableLore,
  type PrepItemId,
  type VehicleStorageSlot,
} from '../story/phase02Data';
import {
  canConfirmDeparture,
  getMissingMandatoryItems,
  type PreparationState,
} from '../story/preparationState';

interface PreparationHudProps {
  zone: 'PREPARATION_HOME' | 'PREPARATION_STATION' | 'DEPARTURE';
  prep: PreparationState;
  activeInteractable: ActiveInteractablePrompt | null;
  activeLore: InspectableLore | null;
  inventoryOpen: boolean;
  noticeToast: string | null;
  cabinExitLocked: boolean;
  exteriorCameraLocked: boolean;
  speedKmh: number;
  onInteract: () => void;
  onToggleInventory: () => void;
  onMoveItemSlot: (id: PrepItemId, slot: VehicleStorageSlot) => void;
  onExitVehicle: () => void;
  onToggleExteriorCam: () => void;
  onQuickDriveToStation: () => void;
  onOpenDeparture: () => void;
  onCloseLore: () => void;
  onPause: () => void;
  onOpenSettings: () => void;
}

const SLOT_LABELS: Record<VehicleStorageSlot, string> = {
  ignition: 'Ổ khóa',
  glovebox: 'Hộc xe',
  center_tray: 'Khay giữa',
  passenger_seat: 'Ghế phụ',
  trunk: 'Cốp sau (khóa sau khi đi)',
};

export const PreparationHud: React.FC<PreparationHudProps> = ({
  zone,
  prep,
  activeInteractable,
  activeLore,
  inventoryOpen,
  noticeToast,
  cabinExitLocked,
  exteriorCameraLocked,
  speedKmh,
  onInteract,
  onToggleInventory,
  onMoveItemSlot,
  onExitVehicle,
  onToggleExteriorCam,
  onQuickDriveToStation,
  onOpenDeparture,
  onCloseLore,
  onPause,
  onOpenSettings,
}) => {
  const missingMandatory = getMissingMandatoryItems(prep);
  const depCheck = canConfirmDeparture(prep);

  const objectiveLine =
    missingMandatory.length > 0
      ? 'Vào nhà kiểm tra bàn làm việc: lấy Ví tiền ($47.50) & Sổ ghi chú.'
      : prep.fuelL < 59.5
        ? 'Lên xe sedan, lái ra trạm xăng Pinecrest Fuel & Mart để đổ đầy bình (60L).'
        : 'Đã sẵn sàng rời thị trấn — lái tới biển County Route 11 hoặc xác nhận khởi hành.';

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      {/* Top Bar: Minimal Objective + Cash/Fuel Readout + Utility Buttons */}
      <div className="flex items-start justify-between p-4 md:p-5 gap-4">
        <div className="bg-[#0b0f14]/84 border-l-2 border-[#c98b3c] px-4 py-2.5 max-w-md shadow-lg">
          <div className="flex items-center gap-2 font-mono-hud text-[10px] uppercase tracking-[0.22em] text-[#d9a459]">
            <Compass className="w-3.5 h-3.5" />
            {zone === 'PREPARATION_STATION'
              ? 'PINECREST FUEL & MART · OCT 2013'
              : 'NHÀ CỦA DANIEL MILLER · CHUẨN BỊ'}
          </div>
          <p className="font-mono-hud text-xs text-[#ece5d8] mt-1 leading-snug">
            {objectiveLine}
          </p>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <div className="bg-[#0b0f14]/88 border border-[#4a545e]/60 px-3 py-1.5 font-mono-hud text-xs text-[#e5dccb] flex items-center gap-4 tabular-nums">
            <span className="text-[#e5c07b]">${prep.cashUsd.toFixed(2)}</span>
            <span className="flex items-center gap-1.5 text-[#9bc9b3]">
              <Fuel className="w-3.5 h-3.5" />
              {prep.fuelL.toFixed(0)}/{prep.fuelCapacityL}L
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleInventory}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#0b0f14]/88 hover:bg-[#17202a] border border-[#56626e]/60 hover:border-[#d9a459] text-[#e6dfd2] font-mono-hud text-xs cursor-pointer"
          >
            <Briefcase className="w-3.5 h-3.5 text-[#d9a459]" />
            ĐỒ [I]
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Cài đặt"
            className="p-1.5 bg-[#0b0f14]/88 hover:bg-[#17202a] border border-[#56626e]/60 text-[#d8d0c3] cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onPause}
            aria-label="Tạm dừng"
            className="p-1.5 bg-[#0b0f14]/88 hover:bg-[#17202a] border border-[#56626e]/60 text-[#d8d0c3] cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Subtle Center Reticle when walking in First-Person */}
      {!prep.inVehicle && !activeLore && !inventoryOpen && (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div
            className={`w-1.5 h-1.5 rounded-full transition-colors ${
              activeInteractable ? 'bg-[#e8b25a] scale-125' : 'bg-white/60'
            }`}
          />
        </div>
      )}

      {/* Contextual [E] Interaction Prompt */}
      {activeInteractable && !activeLore && !inventoryOpen && (
        <div className="fixed left-1/2 bottom-24 -translate-x-1/2 pointer-events-auto">
          <button
            type="button"
            onClick={onInteract}
            className="flex items-center gap-3 px-5 py-2.5 bg-[#0b0f14]/92 hover:bg-[#161e28] border border-[#d9a459]/75 text-[#f5efe2] font-mono-hud text-xs shadow-xl cursor-pointer"
          >
            <span className="px-2 py-0.5 bg-[#d9a459] text-[#0c0f13] font-bold">E</span>
            <span className="text-left">
              <span className="block font-semibold">{activeInteractable.labelVi}</span>
              <span className="block text-[10px] text-[#aeb7c0]">{activeInteractable.labelEn}</span>
            </span>
          </button>
        </div>
      )}

      {/* Notification Toast */}
      {noticeToast && (
        <div className="fixed left-1/2 top-20 -translate-x-1/2 bg-[#0d141b]/95 border border-[#c98b3c]/70 px-4 py-2 font-mono-hud text-xs text-[#f2eadc] shadow-xl max-w-lg text-center">
          {noticeToast}
        </div>
      )}

      {/* Bottom Controls Strip (Contextual for Walking vs Seated in Sedan) */}
      <div className="fixed bottom-4 left-4 right-4 flex flex-wrap items-end justify-between gap-3">
        <div className="bg-[#0b0f14]/84 border border-[#444e58]/55 px-3.5 py-2 font-mono-hud text-[11px] text-[#c5beb0]">
          {prep.inVehicle ? (
            <div className="flex items-center gap-3">
              <span className="text-[#e5c07b] font-semibold tabular-nums">{speedKmh} KM/H</span>
              <span>W/S: Ga-Phanh · A/D: Lái · [E] Tương tác / Xuống xe</span>
            </div>
          ) : (
            <span>WASD: Đi bộ · Kéo chuột / Q-R: Nhìn quanh · [E] Tương tác</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          {prep.inVehicle && !exteriorCameraLocked && (
            <button
              type="button"
              onClick={onToggleExteriorCam}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#0b0f14]/90 hover:bg-[#18222c] border border-[#5a6672]/70 text-[#e4ddd0] font-mono-hud text-[11px] cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-[#d9a459]" />
              {prep.exteriorInspectionCam ? 'CABIN [V]' : 'GÓC NHÌN NGOÀI [V]'}
            </button>
          )}

          {prep.inVehicle && !cabinExitLocked && (
            <button
              type="button"
              onClick={onExitVehicle}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#0b0f14]/90 hover:bg-[#18222c] border border-[#5a6672]/70 text-[#e4ddd0] font-mono-hud text-[11px] cursor-pointer"
            >
              <Car className="w-3.5 h-3.5 text-[#9bc9b3]" />
              XUỐNG XE [E]
            </button>
          )}

          {zone === 'PREPARATION_HOME' && prep.inVehicle && (
            <button
              type="button"
              onClick={onQuickDriveToStation}
              className="px-3 py-1.5 bg-[#19352c] hover:bg-[#23493d] border border-[#4f947c]/70 text-[#e6f4ee] font-mono-hud text-[11px] cursor-pointer"
            >
              TỚI TRẠM XĂNG PINECREST
            </button>
          )}

          {depCheck.allowed && (
            <button
              type="button"
              data-testid="open-departure-btn"
              onClick={onOpenDeparture}
              className="px-3.5 py-1.5 bg-[#8f2622] hover:bg-[#a92e29] border border-[#de6a64]/70 text-[#f7f2e8] font-mono-hud text-[11px] font-semibold tracking-wider cursor-pointer"
            >
              XÁC NHẬN KHỞI HÀNH
            </button>
          )}
        </div>
      </div>

      {/* Inspectable Lore Document / Attendant Dialogue Modal */}
      {activeLore && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 pointer-events-auto">
          <div className="w-full max-w-lg bg-[#10141a] border border-[#c98b3c]/70 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#3a434d] pb-3">
              <div>
                <p className="font-mono-hud text-[10px] uppercase tracking-[0.22em] text-[#d9a459]">
                  {activeLore.titleEn}
                </p>
                <h3 className="font-vhs text-3xl tracking-wider text-[#f3ece0] mt-0.5">
                  {activeLore.titleVi}
                </h3>
              </div>
              <button
                type="button"
                onClick={onCloseLore}
                className="p-1.5 border border-[#4c5560] text-[#cfc7b8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="font-mono-hud text-sm text-[#ece5d8] leading-relaxed mt-4">
              {activeLore.bodyVi}
            </p>
            <p className="font-mono-hud text-xs text-[#a5afb8] leading-relaxed mt-3 border-t border-[#2c343d] pt-3">
              {activeLore.bodyEn}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={onCloseLore}
                className="px-5 py-2 bg-[#c98b3c] hover:bg-[#db9b49] text-[#0c0f13] font-mono-hud text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                ĐÓNG [ESC]
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Vehicle Inventory & Cabin/Trunk Storage Slot Organizer */}
      {inventoryOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 pointer-events-auto">
          <div className="w-full max-w-2xl bg-[#0f1318] border border-[#5d6874]/75 p-6 shadow-2xl max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-[#38414b] pb-3">
              <div>
                <p className="font-mono-hud text-[10px] uppercase tracking-[0.22em] text-[#d9a459]">
                  VEHICLE STORAGE · BEFORE DEPARTURE
                </p>
                <h3 className="font-vhs text-3xl tracking-wider text-[#f5efe2]">
                  SẮP XẾP VẬT PHẨM TRONG XE SEDAN
                </h3>
              </div>
              <button
                type="button"
                onClick={onToggleInventory}
                className="p-1.5 border border-[#4a535e] text-[#cfc7b8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 p-3 bg-[#1b1512] border border-[#945a3c]/60 font-mono-hud text-[11px] text-[#e8c6a8] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#e07a5f] shrink-0" />
              <span>
                Lưu ý: Các vật phẩm để trong <strong>Cốp sau (Trunk)</strong> sẽ{' '}
                <strong>không thể lấy ra</strong> sau khi bạn rời thị trấn vì không thể xuống xe.
              </span>
            </div>

            <div className="mt-4 space-y-2.5 font-mono-hud text-xs">
              {PREP_ITEMS.map((item) => {
                const stored = prep.collected[item.id];
                return (
                  <div
                    key={item.id}
                    className={`p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      stored
                        ? 'bg-[#141a21] border-[#4b5866]'
                        : 'bg-[#0c1015] border-[#2c333b] opacity-65'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[#f2eadc] font-semibold">{item.nameVi}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 ${
                            item.mandatory
                              ? 'bg-[#6e2420] text-[#f7d8d6]'
                              : 'bg-[#26313d] text-[#b8c4d0]'
                          }`}
                        >
                          {item.mandatory ? 'BẮT BUỘC' : 'TÙY CHỌN'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#9fa8b2] mt-0.5">{item.descriptionVi}</div>
                    </div>

                    {stored ? (
                      <div className="flex items-center gap-2">
                        {item.id === 'car_keys' ? (
                          <span className="text-[11px] text-[#9bc9b3] px-2 py-1 bg-[#14261f] border border-[#3d735e]">
                            Ổ khóa (Cabin)
                          </span>
                        ) : (
                          <select
                            aria-label={`Vị trí cất ${item.nameVi}`}
                            value={stored.slot}
                            onChange={(e) =>
                              onMoveItemSlot(item.id, e.target.value as VehicleStorageSlot)
                            }
                            className="bg-[#0b0f14] border border-[#5f6b78] text-[#ece5d8] px-2.5 py-1 text-[11px] cursor-pointer"
                          >
                            {(['glovebox', 'center_tray', 'passenger_seat', 'trunk'] as const).map(
                              (slot) => (
                                <option key={slot} value={slot}>
                                  {SLOT_LABELS[slot]}
                                </option>
                              ),
                            )}
                          </select>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-[#8d96a0]">Chưa nhặt</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
