# Phase 09 — Performance, regression, quality gates & release
**Mục tiêu:** xác nhận trải nghiệm chạy được, đẹp, có nhịp kinh dị, không chỉ báo cáo số dòng code.

## A. Target và phương pháp
Máy tham chiếu chủ dự án: Acer Aspire A315-51, i3-7020U, Intel HD 620, RAM 8 GB, màn 1366×768. Đây là mục tiêu kiểm thử, không có quyền benchmark máy này từ AI Studio nếu không được cung cấp kết quả. Target đề xuất Low: 30 FPS ổn định (33.3 ms/frame) ở 720p–768p; trên máy mạnh hơn mục tiêu 60 FPS. Đo median, p95/p99 frame time, 1% low nếu có mẫu đủ; không suy ra FPS từ lý thuyết. Log browser, resolution, preset, seed, segment, thời gian đo, WebGL capabilities. Không coi FPS lúc menu là FPS gameplay.

## B. Tối ưu theo bottleneck
CPU: fixed step + cap substep, không allocation trong loop, pooling, spatial queries, chunk prefetch budget, workers cho generation khi cần, không update mọi tree/NPC mỗi frame, tránh React rerender toàn màn hình mỗi tick. GPU: instancing, batching mesh tĩnh, frustum/distance culling, selective shadows, material reuse, mirror rate limit, gộp VHS passes, render scale, lightweight fog. Memory: shared assets, disposal/reference count, không giữ mọi chunk trong GPU, texture cache hợp lý, preload critical asset, tránh clone texture/material không cần. Network: lazy load optional art, compressed delivery nếu không làm giảm chất lượng gốc, asset retry và fallback, không phụ thuộc dịch vụ AI realtime.

Giữ nguyên master 139737 triangles nguồn (nếu cung cấp) và texture gốc. Không tự tạo phiên bản giảm chất lượng xe nếu chưa được chủ dự án đồng ý. Nếu bottleneck chính là xe, báo cáo profiling, thử culling các phần không nhìn thấy theo camera và material batching không phá pivot; không tự decimate. Không cắt chi tiết gần để làm đẹp benchmark. LOD rừng được phép vì rừng chỉ tạo cảnh.

## C. Test matrix
| ID | Kiểm tra | Điều kiện đạt |
|---|---|---|
| T01 | Boot/build | Chạy được, không lỗi mới critical, preview không blank |
| T02 | Intro/skip | Chuyển đúng state, subtitle readable |
| T03 | Prep/fuel | Đủ tiền đầy bình, vật phẩm đúng slot |
| T04 | Departure | Không thoát cabin/camera ngoài, pause luôn được |
| T05 | Vehicle | Controls, physics ổn định, wheel/gauge đúng, không NaN |
| T06 | Distance | 11×1609.344 + 1000 m, sai số ghi rõ |
| T07 | Procedural | 20 seed logic, 3 seed visual nếu có thể, không seam hoặc gap |
| T08 | Event | 11 profiles đúng thứ tự, không trigger lại khi reverse |
| T09 | Cinematic | Không driving input khi tầm nhìn mất, skip/resume sạch |
| T10 | Story scope | Không loot/UES/Normal hoặc khám phá rừng |
| T11 | Art | Matched screenshots, neutral + night + VHS off/on |
| T12 | Audio | Gesture unlock, mute, volume, pause, no clipping |
| T13 | Accessibility | Reduced effects, subtitle, remap, keyboard, focus, mobile |
| T14 | Ending | Final stretch đúng, ending/credits/replay hoạt động |
| T15 | Lifecycle | Restart 5 lần, không nhân đôi listener/RAF/audio graph |
| T16 | Performance | Log frame time representative M2/M5/M6/M8/M11, không bịa |
| T17 | Long run | Full session 30–45 phút hoặc debug traversal + ghi rõ giới hạn |
| T18 | Asset/license | Manifest đầy đủ, no missing/404, original files protected |
| T19 | Failure recovery | Loading error, pointer lock failure, context loss/fallback hợp lý |
| T20 | Release | Production build, debug hidden, no secrets, credits |

## D. Kiểm thử cảm giác kinh dị (không đo bằng số jumpscare)
Mời người chơi thử tự nguyện, có thể giảm hiệu ứng hoặc dừng bất cứ lúc nào. Sau lượt thử hỏi 5 câu: (1) thời điểm nào thấy thế giới thay đổi? (2) đoạn nào nhàm/lặp? (3) hồ M5 có tạo khoảng thở không? (4) âm thanh có khiến không gian đáng tin không? (5) có khó nhìn/khó điều khiển hoặc khó chịu do VHS không? Ghi phản hồi ẩn danh tự nguyện; không suy luận sức khỏe hay cảm xúc từ camera. Nếu không có playtester, ghi chưa test, không giả feedback. Ưu tiên sửa nhịp, contrast, độ chi tiết và audio trước khi thêm hiệu ứng mạnh.

## E. Release artifact checklist
Build chạy trên target browser; README controls & known issues; asset manifest và license/credits; production config; version schema; test report; screenshot set; hướng dẫn benchmark máy thật. Nếu phát hành web public, không phụ thuộc file local tuyệt đối, token secret, private URL. Cần xác minh quyền chuyển thể trước public release. Chưa có license thì chỉ coi là prototype cá nhân. Không công bố '100% nguyên tác' hoặc 'photorealistic' nếu chưa được xác nhận.

## Prompt Gemini
```text
Run Phase 09 as a production-readiness and performance pass. Profile the actual existing web game using representative scenes and documented hardware/browser settings. Optimize measured CPU, GPU and memory bottlenecks through lifecycle cleanup, streaming, instancing, culling, material reuse, physics proxies, shader efficiency, mirror/shadow budgets and render resolution. Preserve the original high-detail Volvo source and texture quality; do not decimate it. Run the 20-item test matrix, recording PASS/FAIL/NOT RUN with actual evidence and commands. Verify all 11 story milestones, seamless 1:1 distance, cinematic input safety, no Story loot or Normal features, accessibility, complete ending, and repeated restart. If you cannot benchmark the owner's 8 GB laptop, provide reproducible manual test instructions instead of fabricated FPS. Deliver a runnable production build, asset manifest, credits, known limitations and a prioritized bug list. Do not claim release-ready until all critical gates are satisfied. Stop and wait for owner review.
```
