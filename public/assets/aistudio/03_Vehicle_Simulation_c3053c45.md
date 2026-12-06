# Phase 03 — High-fidelity vehicle & simulation
**Mục tiêu:** chiếc xe là nhân vật thứ hai của game. Không biến xe thành một hộp chạy theo spline trong gameplay thường. Vật lý, hình ảnh, animation, audio dùng chung trạng thái; cinematic riêng có quyền điều khiển tự động.

## A. Asset pipeline và chất lượng
Nếu có file Volvo240_Phase03_1_Realism.blend (hoặc bản mới hơn), yêu cầu chủ dự án cung cấp file GLB đã export, không tự giả định AI Studio truy cập được máy cá nhân. Giữ master Blender và 139737 triangles gốc, 7 texture gốc; nội thất bổ sung được phép tăng chi tiết. Giữ source geometry bị archive riêng với active mesh; không export mesh ẩn chồng vào cockpit. Không decimate/retopo/downscale texture gốc, không tự giảm chất lượng để đạt FPS. Phân biệt LOD bổ sung do chủ dự án phê duyệt với master không được sửa. Nếu thiếu asset, tạo interface và placeholder minh bạch, chưa nghiệm thu hình ảnh final.

Chọn một đời/trim Volvo 240 cụ thể và đối chiếu ảnh tham khảo; không trộn dashboard hiện đại với sedan cổ. Cấu hình làm việc 4.8 m × 1.7374 m × 1.4309 m, wheelbase 2.6256 m, track trước/sau 1.4538/1.4334 m theo báo cáo Phase 2; không gọi đây là thông số OEM đã xác minh. Blender source -Y forward, Z up, +X left; adapter đổi sang quy ước engine và xác minh bằng axis gizmo. Không dùng trục trái/phải theo suy đoán. Giữ pivot bánh/cửa/kính/wiper đã kiểm thử. Model có bản quyền rõ ràng; texture CC0 hoặc license cho phép, manifest nguồn và ghi công.

## B. Asset contract
Node names/metadata mapping: Chassis, Wheel_FL/FR/RL/RR (steer, roll, visual), Door_FL/FR/RL/RR, Window_FL/FR/RL/RR, Wiper_L/R, Hood, Trunk, FuelFlap, SteeringWheel, GearLever, HandBrake, Pedal_Clutch/Brake/Throttle, Gauge_Speed/RPM/Fuel/Temp, TripMeter, Radio, HVAC, Mirror_L/R/Rear, Camera_DriverEye. Tên thực tế có thể khác, dùng mapping JSON. Kiểm tra scale, bounds, material slots, normals, UV, texture references, animation pivots trước runtime. Collision proxy và render mesh tách riêng; không dùng triangle mesh chi tiết làm dynamic collider. Xe không có rigidbody riêng cho từng nút bấm; animation local transform theo state.

## C. Vật lý trong web game
Chọn một solver tương thích stack, ví dụ raycast vehicle hoặc rigidbody solver với wheel contacts. Không cài hai engine vật lý cùng lúc. Fixed step 60 Hz, clamp delta khi tab trở lại, giới hạn substeps (đề xuất tối đa 4), interpolation render. Các thông số khởi điểm mang tính gameplay: mass 1350 kg, 4 xi-lanh 2.3 L, 115 HP, 5 số sàn, dẫn động sau, tank 60 L; tune bằng bài test trong môi trường ảo. Không tự nhận là mô hình động lực học OEM.

- Suspension: mỗi bánh có spring/damper, contact normal và hành trình; giới hạn dao động, tránh xuyên mặt đường và giật khi chunk nối.
- Drivetrain: torque curve, RPM idle/redline, gear ratios, clutch engagement mô phỏng, engine load, drag; automatic shift assist mặc định tùy chọn để người chơi không bị kẹt. Không biến thành hướng dẫn lái xe thật.
- Tire model: lực dọc/ngang liên tục theo contact/slip, lực ma sát bị giới hạn theo tải; mặt đường asphalt/gravel ảo có profile khác nhau. Giới hạn steering angle theo tốc độ để tránh cảm giác xoay tức thời; phanh và coast có quán tính.
- Body: trọng tâm phù hợp, lực cản, roll/pitch/yaw, va chạm hàng rào ổn định; collision phải tránh tunneling. Không biến lỗi vật lý thành jumpscare. Camera tách spring nhẹ, không rung quá mức.
- Fuel: tiêu hao theo thời gian engine bật và tải, không tiêu hao khi pause. Với 18.7 km ở mức 10 L/100 km chỉ khoảng 1.87 L khi di chuyển (chưa tính idle); bình đầy dư sức. Cảnh mất điện/engine do director, không âm thầm rút nhiên liệu. Không thiết kế thao tác sửa xe giữa Story.
- Control arbitration: driving input chỉ có tác dụng ở state có tầm nhìn và quyền lái. Cinematic mất tầm nhìn vô hiệu hóa throttle/steer/brake gameplay, giải phóng input đang giữ, hệ thống cinematic đưa xe tới pose hợp lệ; khi trả quyền, camera rõ và state input sạch. Không mô phỏng thử thách lái xe mù.

## D. Cockpit và tương tác
Đồng hồ analog readable từ DriverEye: speed, RPM, fuel, engine temperature, warning lights. Trip meter đơn vị mi reset ở đầu tuyến; số dạng cơ học hoặc LED phù hợp cấu hình. Dữ liệu trip và route progress tách nhau; không thêm HUD mile mặc định. Kim có smoothing nhưng không lag quá mức, về 0 khi mất nguồn phù hợp kịch bản; trip được lưu. Đèn nội thất và indicator có nguồn emissive hợp lý, không làm kính phản chiếu trắng toàn màn hình.

Radio có power, volume, tune, preset và cassette trang trí; climate có fan, temp, airflow; nút đèn, wiper, gương, hộc đồ. Tất cả dùng interaction raycast/hitbox và label ngắn, keyboard binding tùy chọn, không dùng menu inventory mặc định. Sau departure chỉ thiết bị trong xe; cửa/cửa kính có quyền theo kịch bản, không mở lối thoát. Gương: render-to-texture ở tần số thấp có culling hoặc giải pháp fallback đã ghi rõ; tránh render cả world ba lần mỗi frame. Không để camera clip qua ghế/trần. Camera free-look giới hạn theo không gian cabin.

Vật liệu: sơn ô tô PBR, nhựa sần, vải ghế weave đúng scale, cao su matte, chrome hợp lý, kính trong đủ nhìn; kiểm tra daylight/neutral trước night. Giữ model detail, không thêm bevel đại trà. Ưu tiên 2K cho các texture mới có close-up; 4K chỉ khi có lợi ích rõ và đủ bộ nhớ, không hạ texture gốc. Asset export phải tái hiện được texture bake; không kỳ vọng Blender shader procedural tự chạy trên web.

## E. Test gate
- Lái thử tuyến ảo thẳng, cua, dốc, gồ ghề, phanh; đo timestep và sai lệch trạng thái tại render FPS khác nhau; không NaN, không lật/teleport do bug.
- Wheel spin đúng trục, steering hướng đúng, các pivot đóng/mở đúng khi chuẩn bị; 22 mechanical controls của source chỉ được gọi là đạt khi test lại trên asset tích hợp.
- Kiểm tra camera eye, dashboard readability, radio/wiper/gauge response, fuel không âm, pause không tiêu hao.
- Có ảnh cockpit trước/sau dưới ánh sáng trung tính và night; nêu rõ asset thật hay placeholder. Test fallback khi thiếu GLB.

## Prompt Gemini
```text
Implement Phase 03 using the approved vehicle specification. Preserve the current project and the completed preparation state. Build a modular fixed-step virtual driving simulation with independent wheel contacts, suspension, steering, drivetrain, braking, fuel and collision proxies. Use game-appropriate assistance options and ensure driving controls are disabled whenever cinematic visibility is unavailable. Build an asset adapter for the high-detail Volvo 240, preserve all supplied original geometry/textures and mechanical pivots; do not silently decimate or downscale the source. If the GLB is unavailable, deliver a working temporary car and explicitly mark the production asset as pending. Implement a readable first-person cockpit, physical gauges, mile trip meter, radio and climate controls, wipers, headlights and interior interaction points. Use actual simulation state for animation and audio hooks. Test fixed-step stability, collisions, fuel, control locks and camera clipping. Provide actual screenshots and test evidence when supported. Do not proceed to the next phase or implement Normal Mode.
```
