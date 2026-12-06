# 11 MILES — WEB EDITION | Master Game Design & triển khai
**Bản đặc tả 1.0 • Story Mode first • 06/12/2026**

## 1. Mục đích và cách dùng
Đây là bộ đặc tả chuyển dự án 11 Dặm Đường từ Roblox sang game web đang được xây dựng trong Google AI Studio. Không yêu cầu dựng lại từ đầu. Đưa từng tài liệu cho Gemini cùng prompt cuối file, theo thứ tự 01–09. Chỉ tiếp tục khi phase trước đạt tiêu chí nghiệm thu. Tài liệu 10 là ghi chú Normal Mode, **không triển khai ngay**. File 11 là prompt kiểm tra cuối mỗi phase.

Nguồn thiết kế: các quyết định trong cuộc thảo luận của chủ dự án và ảnh preview Google AI Studio. Chưa có source code web, file Blender hoặc tài nguyên âm thanh đi kèm bộ tài liệu. Không xác minh được bản đăng đầu tiên của creepypasta; các mốc môi trường dưới đây là tóm lược định hướng đã thảo luận, không phải bản dịch nguyên văn hay chứng nhận trung thành tuyệt đối. Mọi nội dung mới cần được gắn nhãn là chuyển thể. Trước khi phát hành bản chuyển thể, xác minh quyền sử dụng tác phẩm, tên, model xe, texture và âm thanh.

## 2. Tầm nhìn
**Psychological Horror × Simulation Driving × Procedural World × VHS Cinematic.** Một người bình thường trong khủng hoảng tài chính bước vào một không gian hư cấu bất thường. Người chơi trải nghiệm chuyến đi qua góc nhìn trong xe; cảm giác kinh dị đến từ những điều quen thuộc dần trở nên sai lệch, chứ không phải liên tục hiện quái vật hoặc làm tối màn hình.

Ba trụ cột: (1) chiếc xe có trọng lượng, chức năng và vật liệu đáng tin; (2) môi trường có cấu trúc, chiều sâu và nhịp điệu; (3) âm thanh, ánh sáng và các hiện tượng kể chuyện phối hợp nhất quán. VHS là lớp ngôn ngữ hình ảnh trên nền 3D tốt, không dùng để che model xấu. Cần đẹp ở cả khi tắt VHS.

## 3. Quyết định và phạm vi
| Hạng mục | Đặc tả |
|---|---|
| Nền tảng | Web, Google AI Studio; không Roblox/Luau |
| Phạm vi triển khai | Story Mode, một người (đề xuất đã dùng xuyên suốt); Normal Mode hoãn |
| Nhân vật | Cốt truyện cố định: thất nghiệp và nợ nần; Daniel Miller là tên làm việc |
| Bối cảnh | Mỹ, tháng 10/2013 (đề xuất trước đó); VHS là phong cách hình ảnh, không bắt buộc năm 1994 |
| Góc nhìn | First-person; đi bộ và nhìn ngoài xe chỉ trong giai đoạn chuẩn bị |
| Xe | Volvo 240-inspired, mặc định, số sàn, màu xanh rêu tối dự kiến; nội thất đúng đời xe đã chọn |
| Lái | Mô phỏng vật lý chân thực trong game, dễ tiếp cận bằng tùy chọn trợ lực điều khiển |
| Bản đồ | 1:1 theo mét, địa hình ngẫu nhiên theo seed, thứ tự chủ đề cố định, nối liền |
| Hành trình | 11 × 1609.344 m + 1000 m kết; 18,702.784 m, chưa tính đường chuẩn bị |
| Thời lượng | Mục tiêu ban đầu khoảng 30 phút; ưu tiên giữ tỷ lệ 1:1, phần chính 25–30 phút; tổng dự kiến khoảng 32–43 phút với mở đầu/chuẩn bị. Không ép người chơi bằng đồng hồ đếm ngược |
| UI | Đồng hồ trip trong xe, không HUD dặm; hỗ trợ trợ năng tùy chọn |
| Rừng | Đẹp, có nhiều tầng chiều sâu; chỉ tạo cảnh, hàng rào hai bên |
| Story sau khởi hành | Khóa camera ngoài/thoát ghế; không thu thập loot, không tiếp xăng hay sửa xe ngoài đường; giữ tài nguyên đã chuẩn bị trong cabin |
| Radio | Thiết bị tương tác trước hành trình; sự kiện hư cấu có thể chi phối trong hành trình |
| Nhiên liệu | Đầy bình trước đi, tiêu hao hợp lý; không ép cạn bình trong 18,7 km |
| Kết | Đoạn kết cố định, suy ngẫm về mong muốn, không ép chọn điều ước tham lam để bị phạt |

**Ràng buộc an toàn trong thiết kế:** Đây là thế giới giả tưởng, không xây dựng hướng dẫn nghi thức ngoài đời, không chỉ đường tới địa điểm thật, không yêu cầu người chơi nhắm mắt thật hoặc tái hiện việc tự điều khiển phương tiện trong lúc mất tầm nhìn. Các đoạn mất tầm nhìn là cinematic tự động, nhập liệu lái bị vô hiệu hóa; có thông báo trợ năng, tùy chọn bỏ qua và không có nội dung đồ họa gây sốc. Các hành động chuẩn bị xe được biểu diễn bằng tương tác game trừu tượng, không là hướng dẫn vận hành/sửa chữa ngoài đời.

## 4. Vòng lặp tổng thể
BOOT → MENU → OPENING → PREPARATION_HOME → PREPARATION_STATION → DEPARTURE → FICTIONAL_TRANSITION → JOURNEY (M1..M11) → FINAL_STRETCH → ENDING → RESULTS. PAUSE và SETTINGS là overlay; FAILED/RETRY là trạng thái game, không trộn vào hệ thống vật lý. Dừng chuyển động bằng pause trên web một người chơi; không tiêu hao xăng trong pause hoặc khi tab background. Khóa cửa/camera sau DEPARTURE; cho phép pause/thoát ứng dụng bất cứ lúc nào. Chỉ vào JOURNEY khi asset cần thiết và các chunk đầu sẵn sàng.

## 5. Hợp đồng kỹ thuật chung
- Ưu tiên framework, renderer, thư viện hiện có. Nếu thiếu nền 3D phù hợp, đề xuất Three.js/WebGL2 hoặc tương đương sau khi audit; không tự thay framework chỉ vì sở thích. Tách simulation fixed timestep (60 Hz mặc định, có substep nếu profiling cần), render theo frame, UI state và audio.
- Kiến trúc gợi ý: `core/`, `vehicle/`, `world/`, `story/`, `horror/`, `render/`, `audio/`, `ui/`, `assets/`, `tests/`. Có thể ánh xạ vào cấu trúc sẵn có.
- State machine rõ ràng, dữ liệu có schema và version, PRNG seed riêng cho terrain, décor, event, audio; không dùng RNG render làm thay đổi cốt truyện.
- Đơn vị canonical: m, s, kg, rad. Dùng 1 world unit = 1 m; chuyển đổi nếu engine hiện tại khác. 1 mi = 1609.344 m. Tiến độ route theo arc length; không tính tăng dặm bằng tốc độ tích phân khi xe quay vòng. Đồng hồ trip là quãng đường xe thực đi, reset khi vào hành trình; tiến độ cốt truyện là dữ liệu riêng.
- Game state tối thiểu: mode, seed, phase, routeS, maxRouteS, tripM, mileIndex, vehicle state, fuelL, event ledger, accessibility settings. Các mốc cốt truyện idempotent: chạy một lần mỗi lượt.
- Dữ liệu/asset tải bất đồng bộ; có fallback, quản lý disposal, không tạo mới hàng loạt object mỗi frame. Không đặt secret/API key vào frontend. Không cần dịch vụ AI chạy trực tiếp trong gameplay.
- Asset quyền sử dụng rõ ràng, lưu manifest. File Volvo 139737 triangles trước đây là nguồn chi tiết cao: nếu chủ dự án cung cấp, giữ toàn bộ hình học gốc trong master, không decimate hay hạ độ phân giải texture gốc; không tuyên bố đã import khi chưa có file.
- Không giả vờ đã test FPS, screenshot, audio hay source. Ghi rõ kiểm tra đã thực hiện và chưa thực hiện. Giữ project chạy được sau mỗi phase, không dừng ở mockup.

## 6. Bản đồ tài liệu
| File | Công việc | Gate |
|---|---|---|
| 01 | Audit, architecture, test baseline | Preview cũ còn hoạt động, biết chính xác stack |
| 02 | Cinematic, nhà/garage/trạm xăng, chuẩn bị | Từ menu đến departure chơi được |
| 03 | Xe, cockpit, driving physics | Lái ổn định, thiết bị phản hồi, khóa đúng mode |
| 04 | Road generator, forest, streaming | 11 dặm đúng chiều dài, không seam |
| 05 | Story director, sự kiện, entity & nhịp sợ | Mỗi milestone chạy một lần, không lệch thứ tự |
| 06 | Visual fidelity, VHS, lighting | Day/neutral test và night test; không lạm dụng tối |
| 07 | Audio, spatial sound, radio | Âm thanh có chiều sâu, gesture unlock, mix không clip |
| 08 | Ending, UI/UX, accessibility | Hành trình đầu-cuối hoàn chỉnh, menu/pause hoạt động |
| 09 | Performance, regression & release | Có bằng chứng kiểm thử và danh sách giới hạn |
| 10 | Normal Mode — backlog | Không mở rộng Story ngoài phạm vi |
| 11 | Prompt review và sửa lỗi | Dùng sau mỗi phase |

## 7. Prompt bootstrap — gửi đầu tiên vào chính project AI Studio hiện tại
```text
You are the lead engineer and creative director for 11 MILES Web Edition. Read this Master GDD and Phase 01 specification. Continue the EXISTING application in this Google AI Studio workspace; do not create a replacement project, do not discard its functioning code, and do not switch frameworks without documented justification. The existing preview is only a prototype, not the acceptance standard.

The owner has moved the project from Roblox to a browser game. Implement Story Mode first, preserving a fixed fictional narrative, first-person cabin immersion, 1:1 road length, seamless seeded terrain, realistic game vehicle dynamics, high-fidelity 3D visuals, restrained VHS aesthetics, and layered psychological horror. Normal Mode is deferred. Do not implement collectible loot, random roadside choice events, or exterior exploration during the Story journey. Never provide a real-world ritual or simulate driving with vision unavailable: those fictional transitions are automatically controlled cinematics with driving input disabled.

Treat all phase gates as mandatory. First audit the actual source tree, existing gameplay, assets and dependencies; distinguish confirmed facts from assumptions. Work phase by phase. Implement changes rather than only describing them, preserve prior features, and return concrete evidence of tests that you actually ran. If the owner has not supplied the high-detail Volvo model, use a clearly identified temporary asset and keep an import path ready; do not claim its integration. Do not fabricate performance measurements or claim visual accuracy without comparisons. Stop after Phase 01 and report what remains blocked.
```
