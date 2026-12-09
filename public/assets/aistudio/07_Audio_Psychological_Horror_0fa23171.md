# Phase 07 — Audio direction & spatial psychological horror
**Mục tiêu:** người chơi cảm nhận môi trường qua âm thanh ngay cả khi không thấy thực thể. Âm thanh kể chuyện, không chỉ là nhạc nền kinh dị lặp.

## A. Audio graph
Dùng audio system hiện có hoặc Web Audio API theo khả năng project. Một AudioContext/session, resume sau tương tác Start của người dùng (browser có thể chặn autoplay), xử lý lỗi và mute. Buses: Master, Music/Score, Ambience, Vehicle, Interior, Radio, Entity, UI, Cinematic. Gain riêng, compressor/limiter cuối chuỗi để tránh clipping/volume bất ngờ. Không bypass volume setting cho scare. Audio listener theo camera; emitter theo pose xe/world, panning/attenuation có giới hạn. Crossfade loop, không tạo node mới mỗi frame. Release nodes/decoded buffers khi kết thúc session. Khi tab hidden/pause, fade/suspend theo policy, không để audio story chạy tiếp.

## B. Chiếc xe như một không gian âm thanh
- Engine layers: idle, low/mid/high RPM, tải động cơ; crossfade theo RPM/load thật trong game, không đổi pitch vô hạn của một loop.
- Tire/road: khác nhau theo vật liệu ảo, tốc độ, slip; giảm xóc và va chạm nhẹ không phát lại mỗi physics step, dùng debounce.
- Cabin: low-pass nhẹ cho âm bên ngoài khi kính đóng, mưa/gió trên kính, tiếng nhựa/rattle thỉnh thoảng. Chuyển âm smooth khi camera quay. Không sound loop vô cớ mỗi giây.
- Controls: key/ignition, switch, relay, radio knob, wiper, gear shift, HVAC; âm thanh phải đồng bộ animation. Điện mất theo director thì engine/radio/indicator có trạng thái tương ứng, không mute master đột ngột.
- Radio: đài hư cấu EN/VI tùy cốt truyện, băng cassette/nhạc original hoặc licensed, nhiễu có âm lượng giới hạn. Tuning giữa đài có crossfade/static, power và volume thật. Sự kiện M6 có radio override theo director, vẫn chịu master volume và accessibility. Không lấy podcast/nhạc bản quyền trực tiếp.

## C. Bản đồ âm thanh
| Phân đoạn | Soundscape |
|---|---|
| Opening | Nhà máy, giấy, đồng hồ, mưa, máy tính, chìa khóa; không score dồn dập |
| Preparation | Gió, mưa, cửa nhà/trạm, NPC, tiếng xe bình thường |
| M1–2 | Establish engine/road baseline; thiên nhiên dần thưa, road noise thay đổi |
| M3 | Âm rất xa, điểm phát ở rừng, không chắc có thật |
| M4 | Âm lạ tách khỏi ambience, khoảng lặng; không dùng giọng giống lời chỉ dẫn ngoài đời |
| M5 | Gió hồ, nước nhẹ, motif yên bình ngắn; mở không gian |
| M6 | Radio bất thường, relay, ambience tối dần |
| M7 | Spatial cue từ cabin sau, phản xạ nhỏ; âm thanh đủ nghe ở stereo/mono |
| M8 | Gió lạnh, HVAC thay đổi, tiếng cabin thưa dần |
| M9 | Cinematic: âm điện/động cơ mất, âm siêu nhiên trừu tượng, fade và hồi phục |
| M10 | Khoảng lặng có chủ ý, giữ tire/engine nhẹ |
| M11 | Cinematic âm thanh phi thực tế có giới hạn, không la hét chói tai, không chi tiết thương tích |
| Final | Âm thanh quen thuộc trở về, motif mở đầu được giải quyết |

## D. Pacing và logic
Sự khác biệt giữa mức nền và mức bất thường là công cụ chính. Tạo vùng im lặng tương đối (không mute cứng), motif âm thanh lặp lại với biến đổi nhẹ để gợi ký ức. Không scare mỗi 10 giây. Event audio có priority, cooldown, ducking, stop/fade khi event kết thúc. Random ambience độc lập seed story; không tạo âm thanh lạ trong đoạn M5/M10 nếu trái với nhịp chính. Sound trigger không phụ thuộc FPS. Nếu người chơi tắt âm thanh, vẫn có subtitle/cue nhẹ phục vụ hiểu cốt truyện.

## E. Asset và test
Tìm nguồn CC0/CC BY hợp lệ hoặc tự tạo sound nguyên bản; ghi license, URL, author, sample rate, channels, duration. Nén cho web theo browser support, ưu tiên stream nhạc dài, decode effect ngắn; không load mọi thứ trước menu. Không dùng tiếng động khủng khiếp ở mức lớn để ép cảm giác sợ. Test: Start gesture, mute, sliders, pause/restart, tab resume, headphone/stereo/mono, không clip, không node leak, event ledger sync. Báo cáo actual audio test, chưa nghe thực tế thì ghi chưa xác nhận cảm giác.

## Prompt Gemini
```text
Implement Phase 07 using the current renderer/game state and Phase 05 event director. Replace repetitive or generic horror audio with a layered, event-driven soundscape: virtual vehicle RPM/load loops, road and cabin acoustics, environmental ambience, directional distant entities, fictional radio stations and narrative motifs. Implement separate audio buses, user-gesture unlock, graceful crossfades, bounded master volume, limiter, pause/resume, cleanup and subtitle alternatives. Make Mile 5 and Mile 10 quieter for contrast; keep stronger cues sparse and intentional. Use legally reusable or original audio and record attribution. Do not add extreme volume spikes, graphic audio, real-world ritual instructions or audio that encourages dangerous behavior. Preserve the cinematic input locks. Test actual browser playback, stereo/mono behavior, mute, scene transitions and repeated restart. Provide an honest report and stop.
```
