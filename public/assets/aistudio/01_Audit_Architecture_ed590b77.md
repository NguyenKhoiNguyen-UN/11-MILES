# Phase 01 — Audit & nền tảng kỹ thuật
**Mục tiêu:** cứu những phần tốt của prototype, tìm nguyên nhân game chưa đáng sợ và tạo nền có thể phát triển tiếp. Không tạo lại app chỉ để đổi UI.

## A. Audit thực tế
Ảnh preview hiện có: title 11 Dặm Đường, VHS 1994, ô điều ước, nút bắt đầu, thông báo phím lái/đèn/sưởi/radio. Đây là dấu hiệu giao diện, không chứng minh cơ chế dưới source đã đầy đủ. Đọc package manifest, entrypoint, renderer, scene, game loop, input, audio, route, event, UI, asset loading, build scripts. Liệt kê từng module, đường dẫn thật, chức năng, lỗi, nợ kỹ thuật, mức độ giữ lại. Chạy app/build hiện tại nếu môi trường cho phép; ghi console error, hành vi start/restart/pause, FPS chỉ nếu đo được. Chụp baseline với cùng góc nhìn để so sánh các phase sau.

## B. Thiết kế state và dữ liệu
| State | Quyền |
|---|---|
| MENU / SETTINGS | Không simulation, audio menu riêng |
| OPENING | Camera cinematic, skip có kiểm soát |
| PREPARATION | Đi bộ, thao tác tài nguyên mô phỏng |
| DEPARTURE / JOURNEY | Camera trong xe; input lái khi active |
| STORY_CINEMATIC | Camera/simulation được director điều khiển; input lái off |
| FINAL_STRETCH | Cabin, quyền điều khiển nếu có tầm nhìn |
| ENDING / RESULTS | Không input lái; hiển thị kết thúc |
| PAUSED | Tạm dừng timeline, physics, fuel và gameplay audio |

State machine có transition validation, cleanup on exit. `SessionConfig {mode, worldSeed, settings, saveVersion}`; `JourneyState {routeS, maxRouteS, tripM, mileIndex, events, elapsedActive}`; `VehicleState {pose, velocity, angularVelocity, engineRPM, gear, fuelL, electrical, controlLocks}`; `MileProfile {id,startM,endM,environment,roadStyle,eventIds,entityBudget,audioProfile}`. Type/schema theo stack thực tế. Cốt truyện dùng dữ liệu chứ không hardcode rải trong UI. Tách render loop khỏi input/update. Event bus có unsubscribe/dispose. Đảm bảo chỉ có một RAF loop, một listener cho mỗi chức năng, một audio graph/session. PRNG phân luồng và reset được.

## C. Tích hợp dần
Tạo facade cho các hệ thống đang có; adapter chuyển đổi từng phần. Giữ preview chạy trong mỗi commit. Nếu có test runner, dùng lại; nếu không, thêm harness nhẹ phù hợp. Tách debug overlay khỏi UI phát hành. Log event IDs, seed, route progress, resource counts; không log thông tin cá nhân. Save settings/seen intro locally; nếu chưa có save hành trình, ghi là chưa hỗ trợ, không giả checkpoint.

## D. Nghiệm thu
- Build/preview chạy; lỗi đã có từ baseline được phân biệt với lỗi mới.
- Start → restart nhiều lần không nhân đôi input/audio/render loop; pause không tiến clock.
- Báo cáo stack, cây thư mục, mapping module hiện tại → mục tiêu, những phần giữ lại/thay đổi.
- Xác định cách thêm asset GLB/GLTF, texture/audio và fallback. Không tải ngẫu nhiên model ngoài; manifest license.
- Không triển khai toàn bộ 11 dặm ở phase này; chuẩn bị interface và config.

## Prompt Gemini
```text
Implement Phase 01 in the existing web app. Inspect the actual files and runtime before making changes. Produce a baseline inventory and preserve working features. Refactor incrementally into a typed/versioned game state machine, a fixed-step simulation interface, a single render lifecycle, input routing, asset loading, deterministic random streams and a story-event ledger. Prefer the existing engine and libraries. Add a small regression harness and debug diagnostics hidden from release UI. Fix lifecycle errors discovered during the audit. Keep the preview usable; do not prematurely implement later phases. Run the available build and smoke tests and report exact commands, actual results, modified paths, known issues, and next-phase dependencies. Never invent tests or FPS. Stop at the Phase 01 gate.
```
