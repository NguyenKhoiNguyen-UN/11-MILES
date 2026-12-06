import React, { useEffect, useState } from 'react';
import { Fuel, ShieldCheck, ShoppingBag, X } from 'lucide-react';
import type { PrepItemId } from '../story/phase02Data';
import {
  calculateFuelPurchase,
  getDiscretionaryCash,
  getRemainingFullTankCost,
  type PreparationState,
} from '../story/preparationState';

interface FuelMinigameModalProps {
  open: boolean;
  prep: PreparationState;
  onBuyFuel: (liters: number) => { ok: boolean; litersAdded: number; costUsd: number };
  onBuyOptionalItem: (id: PrepItemId) => { ok: boolean; reason?: string };
  onClose: () => void;
}

/**
 * Abstract in-game Pinecrest Fuel & Mart pump interface.
 * Guarantees budget protection: optional purchases can never block affording a full 60L tank ($36.00).
 */
export const FuelMinigameModal: React.FC<FuelMinigameModalProps> = ({
  open,
  prep,
  onBuyFuel,
  onBuyOptionalItem,
  onClose,
}) => {
  const [pumpingLiters, setPumpingLiters] = useState<number | null>(null);
  const [pumpProgress, setPumpProgress] = useState(0);

  useEffect(() => {
    if (pumpingLiters === null) return;
    let raf = 0;
    const start = performance.now();
    const durationMs = 650;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      setPumpProgress(p);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        onBuyFuel(pumpingLiters);
        setPumpingLiters(null);
        setPumpProgress(0);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pumpingLiters, onBuyFuel]);

  if (!open) return null;

  const missingL = Math.max(0, prep.fuelCapacityL - prep.fuelL);
  const fullQuote = calculateFuelPurchase(prep, missingL);
  const q10 = calculateFuelPurchase(prep, 10);
  const q20 = calculateFuelPurchase(prep, 20);
  const fuelReserveUsd = getRemainingFullTankCost(prep);
  const discretionaryUsd = getDiscretionaryCash(prep);
  const hasBatteries = Boolean(prep.collected.spare_batteries);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4">
      <div className="w-full max-w-lg bg-[#0e1417] border border-[#4c7d6b]/80 p-6 shadow-2xl text-[#ece5d8]">
        <div className="flex items-start justify-between border-b border-[#2f453e] pb-3">
          <div>
            <p className="font-mono-hud text-[10px] uppercase tracking-[0.24em] text-[#7ec4a8]">
              PINECREST FUEL & MART · PUMP 01
            </p>
            <h2 className="font-vhs text-3xl tracking-[0.12em] text-[#f5efe2]">
              TRỤ BƠM NHIÊN LIỆU · ${prep.fuelPricePerL.toFixed(2)}/L
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng bơm xăng"
            className="p-1.5 border border-[#495a54] text-[#c4cfc9] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tank Gauge & Cash Status */}
        <div className="mt-4 grid grid-cols-2 gap-3 font-mono-hud text-xs">
          <div className="bg-[#131d21] border border-[#354c46] p-3">
            <div className="text-[10px] text-[#9bb3ab] uppercase tracking-wider">Bình xăng hiện tại</div>
            <div className="text-xl font-bold text-[#9de0c3] mt-1 tabular-nums">
              {prep.fuelL.toFixed(1)} / {prep.fuelCapacityL} L
            </div>
            <div className="mt-2 h-2 bg-[#090e10] border border-[#354c46]">
              <div
                className="h-full bg-[#4fa883] transition-all duration-150"
                style={{ width: `${Math.min(100, (prep.fuelL / prep.fuelCapacityL) * 100)}%` }}
              />
            </div>
          </div>

          <div className="bg-[#131d21] border border-[#354c46] p-3">
            <div className="text-[10px] text-[#9bb3ab] uppercase tracking-wider">Tiền mặt của Daniel</div>
            <div className="text-xl font-bold text-[#e5c07b] mt-1 tabular-nums">
              ${prep.cashUsd.toFixed(2)}
            </div>
            <div className="text-[10px] text-[#9fb2ab] mt-2">
              Cần để đổ đầy 60L: <span className="text-[#f2eadc]">${fuelReserveUsd.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Animated Fill Bar while pumping */}
        {pumpingLiters !== null && (
          <div className="mt-4 bg-[#10211b] border border-[#4fa883] p-3 font-mono-hud text-xs">
            <div className="flex justify-between text-[#b4e8d1]">
              <span>Đang bơm +{pumpingLiters.toFixed(0)}L nhiên liệu...</span>
              <span>{Math.round(pumpProgress * 100)}%</span>
            </div>
            <div className="h-2 bg-[#08120e] mt-2">
              <div
                className="h-full bg-[#6cd4a5]"
                style={{ width: `${Math.round(pumpProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Fuel Selection Buttons */}
        <div className="mt-4 grid grid-cols-3 gap-2.5 font-mono-hud text-xs">
          <button
            type="button"
            disabled={!q10.canAfford || pumpingLiters !== null}
            onClick={() => setPumpingLiters(q10.litersToAdd)}
            className="p-3 bg-[#152126] hover:bg-[#1e3138] disabled:opacity-40 border border-[#49636c] text-center cursor-pointer"
          >
            <div className="font-bold text-[#f2eadc]">+10 L</div>
            <div className="text-[11px] text-[#e5c07b] mt-0.5">${q10.costUsd.toFixed(2)}</div>
          </button>

          <button
            type="button"
            disabled={!q20.canAfford || pumpingLiters !== null}
            onClick={() => setPumpingLiters(q20.litersToAdd)}
            className="p-3 bg-[#152126] hover:bg-[#1e3138] disabled:opacity-40 border border-[#49636c] text-center cursor-pointer"
          >
            <div className="font-bold text-[#f2eadc]">+20 L</div>
            <div className="text-[11px] text-[#e5c07b] mt-0.5">${q20.costUsd.toFixed(2)}</div>
          </button>

          <button
            type="button"
            data-testid="fill-full-tank-btn"
            disabled={!fullQuote.canAfford || pumpingLiters !== null}
            onClick={() => setPumpingLiters(fullQuote.litersToAdd)}
            className="p-3 bg-[#1f4a3c] hover:bg-[#28614f] disabled:opacity-40 border border-[#5bb596] text-center cursor-pointer"
          >
            <div className="font-bold text-[#eefaf4] flex items-center justify-center gap-1">
              <Fuel className="w-3.5 h-3.5" /> ĐẦY BÌNH
            </div>
            <div className="text-[11px] text-[#f5d28b] mt-0.5">
              +{fullQuote.litersToAdd.toFixed(0)}L · ${fullQuote.costUsd.toFixed(2)}
            </div>
          </button>
        </div>

        {/* Convenience Mart Optional Counter Item + Budget Protection Notice */}
        <div className="mt-5 pt-4 border-t border-[#2c3f39] font-mono-hud text-xs">
          <div className="flex items-center justify-between text-[11px] text-[#a7bfb6] mb-2">
            <span className="flex items-center gap-1.5 uppercase tracking-wider">
              <ShoppingBag className="w-3.5 h-3.5 text-[#d9a459]" /> Quầy hàng Pinecrest Mart
            </span>
            <span className="flex items-center gap-1 text-[#7ec4a8]">
              <ShieldCheck className="w-3.5 h-3.5" /> Dự phòng sau đầy bình: ${discretionaryUsd.toFixed(2)}
            </span>
          </div>

          <div className="flex items-center justify-between bg-[#131b20] border border-[#3a4a52] p-3">
            <div>
              <div className="font-semibold text-[#f0e9dc]">Pin dự phòng (Spare Batteries)</div>
              <div className="text-[11px] text-[#9faab2]">Dùng kèm đèn pin cầm tay trong cabin.</div>
            </div>
            <button
              type="button"
              disabled={hasBatteries || discretionaryUsd < 3.5}
              onClick={() => onBuyOptionalItem('spare_batteries')}
              className="px-3 py-1.5 bg-[#24323b] hover:bg-[#314552] disabled:opacity-45 border border-[#5b7482] text-[#f2eadc] font-semibold cursor-pointer"
            >
              {hasBatteries ? 'ĐÃ MUA' : 'MUA · $3.50'}
            </button>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-[#c98b3c] hover:bg-[#db9c4b] text-[#0c0f13] font-mono-hud text-xs font-bold uppercase tracking-wider cursor-pointer"
          >
            HOÀN TẤT
          </button>
        </div>
      </div>
    </div>
  );
};
