# Phase 05 — Story Director, 11 mile profiles & psychological horror
**Mục tiêu:** game gây bất an bằng sự tương phản và câu chuyện, không dựa vào jumpscare. Các profile là thiết kế chuyển thể từ những chủ đề đã thảo luận; không phải văn bản gốc hoặc hướng dẫn thực hiện ngoài đời. Những đoạn mất tầm nhìn chuyển thành cinematic giả tưởng tự động, không điều khiển xe khi màn hình đen.

## A. Director
Mỗi profile chứa `id`, start/end distance, theme, lighting/audio curves, road/forest presets, required beats, allowed entity archetypes, cooldown, camera policies. Event ledger gồm eventId, status (pending/active/complete), route threshold hoặc window, seed, timestamps, cleanup. Event quan trọng không bị random bỏ qua; chỉ thay đổi bố cục décor, vị trí entity phụ mang tính cảnh quan, độ trễ âm thanh trong khoảng cho phép. Trigger theo route arc length, không theo tổng trip, không replay khi lùi. Event state machine `foreshadow → reveal → hold → recovery`; phase transition dọn sạch effect/sound. Không dùng thời gian thực bắt buộc nếu pause.

## B. Story beat sheet
Các mức độ sáng và tension là thang thiết kế tương đối, không phải lux hay thông số tác phẩm. Không dùng bảng điểm này trên HUD. Không sinh loot, NPC nhiệm vụ hoặc tình huống xuống xe ở Story.

| Mile | Tension/10 | Ánh sáng tương đối | Chủ đề triển khai |
|---|---:|---:|---|
| 1 | 1 | 65 | Không khí lạnh và sự tĩnh lặng dần khác thường |
| 2 | 2 | 55 | Mặt đường xấu hơn; tiếng lốp/giảm xóc, rừng dày |
| 3 | 4 | 40 | Bóng người xa trong rừng; sự hiện diện khó xác nhận |
| 4 | 5 | 30 | Âm thanh lạ, nguồn không rõ, những khoảng lặng |
| 5 | 2.5 | 95 | Hồ trăng sáng, cảnh đẹp như khoảng thở không hoàn toàn bình thường |
| 6 | 6.5 | 15 | Bầu trời mất ánh sao; thiết bị và radio có hiện tượng lạ |
| 7 | 7.5 | 12 | Cảm giác hiện diện trong cabin, âm thanh phía sau |
| 8 | 8.5 | 8 | Băng giá giả tưởng, sưởi/đèn không ổn định, áp lực tăng |
| 9 | 9.5 | 0 (ambient) | Cinematic mất nguồn và tầm nhìn, âm thanh kể chuyện; engine điều khiển tự động |
| 10 | 4.5 | 5 | Im lặng bất thường, những bóng xa, chuẩn bị cao trào |
| 11 | 10 | đỏ cục bộ | Cao trào siêu nhiên phi hiện thực; cinematic không input lái, hiệu ứng âm thanh/ánh sáng có giới hạn |
| Final | 0.5 | phục hồi | 1 km đến đoạn kết hư cấu; chuyển dần sang thế giới bình thường |

Giá trị ambient 0 không có nghĩa màn hình đen trong gameplay điều khiển: đèn pha và tín hiệu đường luôn đủ nhìn khi quyền lái đang bật. M9/M11: cắt sang shot cinematic tự động, không nút nhắm mắt/không bắt người chơi giữ phím để lái mù; quyền điều khiển chỉ được trả lại khi tầm nhìn phục hồi. Không cảnh thương tích, không hình ảnh cực đoan, không flash gây khó chịu. Cảnh này nhấn mạnh sự mất kiểm soát bằng ngôn ngữ điện ảnh, không dùng làm thử thách nguy hiểm.

## C. Hướng dẫn art/gameplay cho từng nhóm
M1–2: establish baseline. Âm thanh xe, chuyển động lá cây, cọc rào, ánh đèn pha rõ; cho người chơi học thế giới trước khi phá vỡ kỳ vọng. Lạnh thể hiện qua hơi nước trên kính có kiểm soát, fan/HVAC, ambience; tránh HUD nhiệt độ phiền. M2 thêm rung nhẹ theo mặt đường, không ngẫu nhiên phá xe.

M3–4: thực thể đứng xa trong vùng nhìn ngoại vi, không đứng ngay giữa đường. Chọn điểm có vật che, không spawn ngay trước mặt. Cho âm thanh xuất hiện có khoảng cách và biến đổi theo góc nhìn; không cắt sang camera ngoài xe. Tạo bất định bằng thiếu thông tin thay vì thử thách phản xạ.

M5: landmark độc nhất — mặt hồ, phản chiếu trăng, gió, dải màu xanh bạc. Tăng độ đẹp và giảm density để tạo tương phản. Không phá cảnh bằng random scare lớn. M6: sau cảnh đẹp, sắc màu lạnh, bóng rừng và thiết bị bất ổn có chủ đích; radio trở thành chi tiết kể chuyện. M7: dùng spatial audio, khoảng lặng, gương chỉ khi cần; không quái vật hiện lớn trên mặt người chơi. M8: cảm giác lạnh và suy giảm ổn định thiết bị; giữ đọc được môi trường khi đang điều khiển.

M9/M11: transition cinematic, input lock, audio fade/limit, hiệu ứng thị giác trừu tượng, frame pacing ổn định, không cố tạo lag. Cho phép reduce effects/skip cảnh cường độ cao và kết thúc cinematic tự động ở pose hợp lệ. M10: negative space, im lặng nhưng không tắt toàn bộ âm thanh; người chơi cần nhận ra sự khác biệt. Final: từ từ khôi phục bảng đồng hồ/ánh sáng, không đột ngột nhảy scene. Đoạn kết do Phase 08 triển khai.

## D. Entity & pacing
Archetypes: distant silhouette, peripheral movement, reflected anomaly (hình ảnh phi thực tế trên kính/gương), ambiguous cabin presence (chủ yếu audio). Entity có spawn zone, visibility mask, distance bands, lifetime, animation profile, despawn condition; đặt ngoài vùng playable hoặc là effect cinematic. Không combat, không chase vật lý gây tai nạn, không hù bằng gore. Hạn chế đồng thời; một beat chính/đoạn, cooldown sau beat, không dùng cùng một hiệu ứng liên tiếp. RNG không làm mất beat bắt buộc. Không lấy webcam/micro người chơi để dò cảm xúc; tension là state nội bộ của game, không đánh giá tâm lý thật.

Nhịp kinh dị: establish → subtle deviation → anticipation → brief reveal → recovery. Tạo foreshadow 5–20 giây trong ngữ cảnh ảo (tuning), silence có lý do. Không loop jumpscare, không nhạc nền lớn liên tục. Tension không ép người chơi điều khiển sai, không đảo input hay bắt tiếp tục khi muốn pause. Dấu hiệu lặp lại từ mở đầu (tiếng đồng hồ/nhạc hiệu gốc tự sáng tác) tạo kết nối cảm xúc.

## E. Acceptance
- Tất cả 11 profiles tồn tại, beat bắt buộc đúng thứ tự qua nhiều seed, không trùng event.
- Chạy debug transition qua biên, reverse, pause/resume trong từng cinematic, skip, restart; input lock rõ ràng và khôi phục đúng.
- Không sự kiện Normal, không loot, không xuống xe, không real-world ritual.
- Playtest có câu hỏi tự nguyện: đoạn nào yên tĩnh/bất thường, có nhận ra M5/M6 tương phản không, âm thanh có định hướng không, có thấy lặp/nhàm không. Không tự chấm 'đáng sợ 10/10' hoặc giả feedback. Nếu người chơi không thấy kinh dị, tìm nguyên nhân pacing/asset/audio/lighting trước khi thêm scare.

## Prompt Gemini
```text
Implement Phase 05, the data-driven Story Director. Follow the approved 11-mile thematic profile table and the existing fixed narrative, without reproducing source prose or teaching any real-world ritual. Make horror emerge from subtle deviations, negative space, spatial ambience, distant silhouettes, unreliable fictional devices and controlled cinematic reveals. Preserve deterministic mandatory story beats across procedural seeds. Keep the player inside the vehicle after departure; never spawn Normal Mode loot or optional roadside encounters. Convert all loss-of-visibility sequences into automatically controlled fictional cinematics with driving input disabled and accessible skip/reduced-effects options. Do not add graphic content, relentless jumpscares, forced camera shaking or unsafe control challenges. Test event order, duplicate prevention, reverse, pause, skip, restart and control restoration. Report actual implementation and evidence, and stop.
```
