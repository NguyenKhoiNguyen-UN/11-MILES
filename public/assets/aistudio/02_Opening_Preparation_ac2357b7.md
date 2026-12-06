# Phase 02 — Opening cinematic & Preparation
**Phạm vi Story Mode.** Cốt truyện cố định, không bắt người chơi nhập điều ước trên menu. Chuyển tiếp vào gameplay trong cùng thế giới.

## A. Nhân vật và art direction
Daniel Miller, 32 tuổi, từng làm tại nhà máy, thất nghiệp bốn tháng, đang sống ở thị trấn nhỏ hư cấu tại Mỹ vào tháng 10/2013. Mong có công việc và cuộc sống ổn định, thoát nợ. Số tiền đề xuất: $47.50 còn lại, $28,450 nợ. Đây là chi tiết sáng tạo, không phải nguyên tác. Không trình bày việc theo đuổi truyền thuyết như giải pháp thật cho khó khăn tài chính. Thị trấn không có địa chỉ thật. Mưa nhẹ, màu vàng tungsten, tiếng sinh hoạt; không jumpscare ngay đầu.

## B. Storyboard 108 giây (mốc mục tiêu)
| Thời gian | Hình ảnh, chuyển động và âm thanh |
|---|---|
| 0–12s | Nhà máy: Daniel rời ca cuối, cầm thùng đồ cá nhân; tiếng máy xa dần; không thoại |
| 12–25s | Montage bốn tháng: đơn xin việc, lịch, hóa đơn, số dư; match cut theo bố cục bàn |
| 25–35s | Ngoại cảnh căn nhà trong mưa, camera tiến chậm qua khung cửa, âm mưa chuyển trong nhà |
| 35–50s | Cận giấy báo nợ; bàn tay đặt giấy xuống; câu thoại ngắn: “There has to be another way.” |
| 50–75s | Máy tính cũ, một diễn đàn hư cấu đề cập truyền thuyết về con đường và mong muốn; không hiển thị hướng dẫn/địa điểm/nghi thức thật |
| 75–88s | Nhân vật tắt trang web, do dự, cầm chìa khóa; khoảng lặng có chủ đích |
| 88–100s | Garage sáng dần, chiếc sedan hiện ra; camera cho thấy ngoại thất lần cuối trước hành trình |
| 100–108s | Title reveal 11 MILES / STORY MODE, một nhịp nhiễu VHS nhẹ; blend sang camera mắt người |

Ưu tiên in-engine 3D (camera tracks, keyframes, easing, staged props); cinematic tạm bằng cảnh 3D nhỏ nếu thiếu rig nhân vật, không giả clip đã render. Animation không trượt chân, không camera xuyên đồ. Subtitles EN/VI, có nút skip (lần đầu cũng cho phép để trợ năng); skip đưa đúng state, không bỏ bước chuẩn bị. Camera 2.35:1 letterbox chỉ trong cinematic. UI title của prototype giữ nhận diện nếu phù hợp, sửa năm 1994 trong Story.

## C. Khu vực chuẩn bị cố định
Căn nhà nhỏ: phòng làm việc, garage, các phòng có thể truy cập nếu phục vụ kể chuyện. Đường phố tĩnh dẫn đến trạm xăng hư cấu và cửa hàng. Không cần open world lớn; ưu tiên chất lượng ở đường đi được. Không entity/hù dọa trực tiếp trong khu vực này. Dùng props có mục đích, decals tiết chế, mưa phản chiếu nhẹ. Không dựng mọi căn phòng nếu không có tác dụng gameplay.

## D. Gameplay tương tác
1. Nhận quyền đi bộ trong garage; gợi ý nhiệm vụ ngắn, không spam UI.
2. Kiểm tra đồ cần thiết: chìa khóa, ví, ghi chú cốt truyện (có thể đã mang sẵn theo cinematic; không bắt nhặt lại vô lý). Tùy chọn đèn pin, pin, nước, áo khoác, ảnh gia đình; không có hiệu ứng bảo hộ phép thuật hay miễn trừ sự kiện chính.
3. Lái đến trạm trong khu chuẩn bị. Cho phép xuống xe ở đây, khác giai đoạn khởi hành chính thức. Tiếp nhiên liệu bằng minigame UI trừu tượng: chọn lượng/lệnh fill, animation biểu diễn, thanh tiến độ, thanh toán; không mô tả quy trình vận hành thực tế. Bảo đảm có đủ tiền cho full tank ngay cả khi mua vật dụng bắt buộc; nếu không, giới hạn mua tùy chọn hoặc điều chỉnh kinh tế. Không bắt người chơi thua vì thiếu tài nguyên không báo trước.
4. Giá làm việc $0.90/L, bình 60 L, ban đầu 20 L → $36 đầy bình, còn $11.50. Giá này là thông số game, không xác nhận lịch sử. Optional items đã có ở nhà có thể miễn phí. Không bẫy tiền.
5. Vật dụng có vị trí trong cabin: hộc đồ, khay nhỏ, ghế phụ; nếu để trong cốp thì không lấy được sau departure. Quản lý bằng slot IDs, không mô phỏng vật lý loose props gây rung xe.
6. Nhân viên trạm xăng có hội thoại tùy chọn, chỉ kể về tin đồn hư cấu, không hướng dẫn thực hiện. Không cần NPC phức tạp nếu một animation và voice/subtitle đủ tốt.
7. Confirmation departure: gợi ý lần cuối kiểm tra đồ đạc; khóa ngoại cảnh, camera ngoài và thoát ghế sau xác nhận. Không khóa pause/exit. World transition là hiện tượng hư cấu (tín hiệu radio biểu tượng và cảnh vật biến đổi do game điều khiển); không có chuỗi bước có thể sao chép ngoài đời.

## E. Nghiệm thu
- Từ menu mới đến đoạn bắt đầu hành trình có thể chơi; skip/khởi động lại không kẹt state.
- Đầy bình, đồ đặt đúng vị trí, tiền không âm, tài nguyên giữ qua transition.
- Camera ở ngoài chỉ trong prep; sau departure không thể thoát bằng nút cũ, mouse wheel hoặc đổi camera.
- Có screenshot garage, căn phòng, trạm, title, first-person handoff; ghi nguồn asset và phần placeholder.

## Prompt Gemini
```text
Implement Phase 02 from the attached spec in the existing project, after Phase 01 passes. Replace the free-text wish screen as the Story entry with a fixed in-engine opening about Daniel Miller, a recently unemployed fictional factory worker in 2013. Build the 108-second storyboard using staged 3D scenes, camera tracks, short subtitles, environmental sound hooks and smooth handoff to gameplay. If a character or vehicle asset is missing, use a clearly labeled temporary implementation rather than claiming production quality. Implement the compact fixed preparation area, optional props, an abstract in-game fuel purchase interaction and a budget that guarantees the required full tank. Allow exploration only before the departure confirmation; afterward lock exterior view and exit-seat controls. The fictional world transition must not teach any real-world ritual. Preserve the existing functioning app, implement real interactions rather than static UI, test transitions, skip, restart, budget and control locking. Do not implement Normal Mode. Report exact files and actual test results, then stop.
```
