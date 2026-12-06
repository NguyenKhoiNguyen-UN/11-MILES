import React from 'react';
import { AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import { getPrepItemDef } from '../story/phase02Data';
import {
  canConfirmDeparture,
  getCabinAccessibleItems,
  type PreparationState,
} from '../story/preparationState';

interface DepartureModalProps {
  open: boolean;
  prep: PreparationState;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DepartureModal: React.FC<DepartureModalProps> = ({
  open,
  prep,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  const check = canConfirmDeparture(prep);
  const cabinItems = getCabinAccessibleItems(prep);
  const trunkCount = Object.values(prep.collected).filter(
    (entry) => entry && !entry.accessibleInCabin,
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4">
      <div className="w-full max-w-lg bg-[#0f1217] border border-[#a83e36]/80 p-6 shadow-2xl text-[#ece5d8]">
        <p className="font-mono-hud text-[10px] uppercase tracking-[0.26em] text-[#e07a5f]">
          COUNTY ROUTE 11 · FINAL DEPARTURE
        </p>
        <h2 className="font-vhs text-4xl tracking-[0.12em] text-[#f5efe2] mt-1">
          XÁC NHẬN RỜI KHỎI THỊ TRẤN
        </h2>

        {/* Mandatory Checklist */}
        <div className="mt-4 space-y-2 font-mono-hud text-xs">
          <div className="flex items-center justify-between bg-[#141a21] border border-[#3a4550] px-3 py-2">
            <span>Vật phẩm bắt buộc (Chìa khóa, Ví, Ghi chú)</span>
            {check.allowed ? (
              <span className="flex items-center gap-1 text-[#7fd1ae] font-semibold">
                <CheckCircle2 className="w-4 h-4" /> ĐỦ
              </span>
            ) : (
              <span className="text-[#e07a5f] font-semibold">
                THIẾU: {check.missingMandatory.map((id) => getPrepItemDef(id).nameVi).join(', ')}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between bg-[#141a21] border border-[#3a4550] px-3 py-2">
            <span>Nhiên liệu bình xăng</span>
            <span
              className={`font-semibold tabular-nums ${
                check.tankFull ? 'text-[#7fd1ae]' : 'text-[#e5c07b]'
              }`}
            >
              {prep.fuelL.toFixed(0)} / {prep.fuelCapacityL} L {!check.tankFull && '(Chưa đầy)'}
            </span>
          </div>

          <div className="flex items-center justify-between bg-[#141a21] border border-[#3a4550] px-3 py-2">
            <span>Vật phẩm dùng được trong cabin</span>
            <span className="text-[#d8d0c2]">
              {cabinItems.length} món {trunkCount > 0 ? `(${trunkCount} món trong cốp sau)` : ''}
            </span>
          </div>
        </div>

        {/* Explicit Permanent Post-Departure Lock Warning */}
        <div className="mt-4 p-3.5 bg-[#201212] border border-[#a83e36]/75 font-mono-hud text-[11px] text-[#f2d0cc] space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-[#ff9b8f]">
            <Lock className="w-4 h-4 shrink-0" />
            KHÓA VĨNH VIỄN SAU KHI RỜI THỊ TRẤN
          </div>
          <p className="leading-relaxed">
            Một khi xác nhận khởi hành vào tuyến đường 11 dặm, bạn sẽ{' '}
            <strong>không thể bước ra khỏi xe</strong> và{' '}
            <strong>không thể chuyển sang góc nhìn bên ngoài</strong> trong suốt phần còn lại của
            hành trình. (Menu Tạm dừng, Cài đặt và Thoát vẫn luôn hoạt động bình thường.)
          </p>
        </div>

        {!check.allowed && (
          <div className="mt-3 flex items-center gap-2 font-mono-hud text-xs text-[#f0a56b]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Quay lại nhà lấy đủ Ví tiền và Ghi chú trước khi rời thị trấn.
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3 font-mono-hud text-xs">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 bg-[#181f28] hover:bg-[#222c38] border border-[#525f6d] text-[#d9d2c5] uppercase tracking-wider cursor-pointer"
          >
            QUAY LẠI CHUẨN BỊ
          </button>
          <button
            type="button"
            data-testid="confirm-departure-btn"
            disabled={!check.allowed}
            onClick={onConfirm}
            className="px-5 py-2.5 bg-[#9c2824] hover:bg-[#b8302b] disabled:opacity-40 border border-[#e3706a]/70 text-[#faf5eb] font-bold uppercase tracking-wider cursor-pointer"
          >
            RỜI THỊ TRẤN NGAY
          </button>
        </div>
      </div>
    </div>
  );
};
