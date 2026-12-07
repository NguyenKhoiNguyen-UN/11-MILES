# Phase 06 — Art direction, rendering & VHS
**Mục tiêu:** tạo hình ảnh đáng tin và có thẩm mỹ. VHS là hậu kỳ của một cảnh đẹp, không phải bộ lọc che thiếu sót.

## A. Visual identity
- Bối cảnh Story tháng 10/2013, xe cổ đã qua sử dụng. Màu thân xe xanh rêu tối đề xuất #4E5A46; cản đen nhám, mâm bạc, ghế vải xám, headliner xám sáng. Không dùng sơn gương quá bóng hoặc nhựa bóng toàn cabin.
- Thế giới bình thường: vàng ấm, ánh đèn nhà/trạm có nguồn rõ; mưa nhẹ, không dùng filter tối cực đoan. Rừng: xanh xám, bóng cây có chiều sâu, đèn pha trắng ấm dịu; hồ M5 xanh bạc; M6–10 lạnh và giảm ambient; M11 đỏ cục bộ có kiểm soát.
- Composition từ DriverEye: dashboard ở phần dưới, kính chắn gió chiếm vùng nhìn chính, gương không che đường. Camera FOV khởi điểm 65–75° vertical/horizontal theo engine, phải ghi rõ convention và tune từ screenshot; không cố dùng FOV cực rộng gây méo. Hạn chế bob, roll, chromatic aberration để không mỏi mắt.

## B. Rendering pipeline đề xuất (áp dụng khả năng renderer thực tế)
1. Scene linear HDR hoặc pipeline tương đương; color texture sRGB, data map non-color. Tone mapping nhất quán; exposure không tự bơm sáng tối quá mức mỗi frame. Gamma/tone mapping thực hiện đúng một lần. Kiểm thử reference gray và màu trung tính.
2. PBR materials: base/normal/roughness/metalness; vải ghế có sợi đúng texel scale, nhựa sần và cao su matte; glass có độ truyền sáng và phản chiếu cân bằng. Kính không thành tấm đen/mirror opaque. Bảo toàn asset gốc, chọn CC0 cho material mới, ghi manifest. Không dùng texture ảnh OEM không có quyền làm texture trực tiếp.
3. Lighting: headlight beam có vùng sáng gần/xa hợp lý, cắt theo hình nón mềm, bóng đổ từ vật gần khi budget cho phép; dashboard emissive đọc được. Không chiếu sáng mọi cây bằng point light độc lập. Một nguồn moon/directional + ambient/IBL; fog chiều sâu và ánh đèn tạo cảm giác thể tích bằng kỹ thuật phù hợp budget. Đèn pha phải hỗ trợ thấy đường khi điều khiển.
4. Road/forest: macro variation (màu đất, mảng ẩm, rêu, lá), normal detail và roughness; không dùng một texture tiled lộ pattern. Ánh đèn bám hình học. Cỏ/branches có chuyển động gió nhỏ, silhouette có biến thể; không dùng rừng 2D phẳng sát camera. Hồ: reflection approximation, ripples tinh tế, đường chân trời có lớp mù, mặt trăng không trắng cháy.
5. Shadow & reflection: ưu tiên vật gần xe; resolution và update rate theo preset. Gương nội thất là render pass giới hạn, loại bỏ các effect không cần; ở Low có fallback rõ. Không render scene đầy đủ nhiều lần vô ích. Ambient occlusion/bloom tùy chất lượng, không bắt buộc trên máy yếu.

## C. VHS postprocess — độc lập với lighting
Postprocess chạy sau tone mapping hoặc đúng vị trí theo renderer; tách effect toggles. Cường độ là thông số thiết kế, không cần shader cố bắt chước mọi loại băng. Thời gian shader dùng clock render riêng và không làm thay đổi state gameplay.

| Layer | Mặc định | Điều kiện tăng |
|---|---|---|
| Fine film grain | 2–5% độ sáng tương đối, nhẹ | Scene siêu nhiên |
| Scanlines | rất nhẹ 2–4% opacity | Title/cinematic |
| Chroma bleed | 0.5–1.0 px ở 1080p | Beat có chủ đích; tùy chọn tắt |
| Luma smear / softness | nhẹ, không làm chữ dashboard mờ | Cinematic |
| Tape wobble | hiếm, biên độ nhỏ | Transition có kịch bản |
| Tracking distortion | tắt ở đoạn thường | Ngắn, có fade, không cản lái |
| Vignette | nhẹ | Chỉ hỗ trợ bố cục; không ép tối |
| OSD PLAY / timecode | chỉ title/cinematic hoặc option | Không che đường; không dùng làm mile HUD |

Không làm giảm FPS render thật để tạo VHS. Không giả crash, flash mạnh, nhấp nháy tốc độ cao, rung kéo dài hoặc blackouts trong lúc người chơi đang điều khiển. `Reduced Effects` tắt distortion, chroma, flicker, camera shake, giảm grain; HUD tương tác vẫn rõ. Cảnh mất tầm nhìn chỉ cinematic tự động theo Phase 05. Không dùng UI toàn màn hình giữa gameplay để giải thích mọi hiện tượng.

## D. Quality presets (đề xuất, hiệu chỉnh bằng benchmark)
| Setting | Low | Medium | High |
|---|---|---|---|
| Render scale | 0.65–0.85 | 0.85–1.0 | 1.0 (DPR cap phù hợp) |
| Shadow map | 512–1024 | 1024 | 2048 |
| Forest distance | ngắn hơn với fog liền | trung bình | dài hơn |
| Mirror update | fallback hoặc 8–12 Hz | 12–20 Hz | 20–30 Hz |
| AO/bloom | off/light | selective | selective |
| VHS passes | gộp shader nhẹ | chuẩn | chuẩn + detail |

Không tự giảm triangles/texture gốc của xe ở Low. Tối ưu render scale, cảnh vật xa, shadows, shader, material count, culling, batching trước. Dynamic resolution có hysteresis, không dao động liên tục; cho phép khóa thủ công. Các con số chỉ là điểm khởi đầu, không cam kết FPS.

## E. Visual QA bắt buộc
Chụp cùng góc, cùng seed, cùng exposure: (1) xe ngoại thất trung tính, (2) cockpit trung tính, (3) cockpit đêm nhìn đường, (4) road close-up, (5) M3 forest, (6) M5 lake, (7) M6 darkness, (8) M10 silence, (9) M11 cinematic abstract, (10) VHS off/on. Kiểm tra vải ghế, wheel material, kính, đèn, aliasing, z-fighting, normal seams, UV stretching, shadow popping, texel scale. Ảnh tối không đủ để xác nhận model đẹp. So sánh bản trước bằng capture thật, ghi rõ nếu thiếu asset. Không nhận 'photorealistic' chỉ dựa vào shader count.

## Prompt Gemini
```text
Implement Phase 06 as an art-direction and rendering upgrade of the existing 11 MILES game. First improve the underlying 3D scene with coherent automotive PBR materials, realistic cabin readability, layered forest, non-repeating road materials, credible headlights and a distinctive moonlit lake. Correct geometry and material issues under neutral lighting before applying horror lighting. Preserve all supplied high-detail vehicle geometry and original texture resolutions. Use licensed texture sources, record a manifest, and do not claim assets were downloaded if network access is unavailable. Implement a restrained VHS postprocess with individually configurable grain, scanlines, color bleed, softness and occasional narrative tracking distortion. Keep the image readable and beautiful with VHS disabled. Provide Low/Medium/High presets and reduced-effects options; optimize rendering, not source geometry. Capture matched before/after images and measure actual frame time where possible. Never use darkness or VHS artifacts to conceal poor models or missing gameplay. Stop after the visual gate.
```
