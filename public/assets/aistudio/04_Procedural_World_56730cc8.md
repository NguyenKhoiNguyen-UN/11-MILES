# Phase 04 — 1:1 procedural road & seamless streaming
**Mục tiêu:** một chuyến đi thực sự dài, không lặp một đoạn đường nhỏ dưới màn sương. Địa hình thay đổi theo seed, cốt truyện cố định.

## A. Quy mô và dữ liệu
| Segment | Route range (m) |
|---|---:|
| M1 | 0–1609.344 |
| M2 | 1609.344–3218.688 |
| M3 | 3218.688–4828.032 |
| M4 | 4828.032–6437.376 |
| M5 | 6437.376–8046.720 |
| M6 | 8046.720–9656.064 |
| M7 | 9656.064–11265.408 |
| M8 | 11265.408–12874.752 |
| M9 | 12874.752–14484.096 |
| M10 | 14484.096–16093.440 |
| M11 | 16093.440–17702.784 |
| Final | 17702.784–18702.784 |

Mỗi dặm gồm 8 logical chunk × 201.168 m. Final gồm 5 chunk × 200 m; 93 chunk tổng, không tính prologue. Chunk là đơn vị streaming, không là màn chơi. Đề xuất sai số arc length tối đa 0.1% trên mỗi dặm, tổng sai số được đo và báo cáo; không rút ngắn tuyến để đạt con số. Seed ổn định theo version generator.

## B. Sinh đường có kiểm soát
- Tạo centerline liên tục bằng spline/curve hoặc procedural steering profile, giới hạn curvature/slope/bank để phương tiện ảo chạy được. Tính arc-length lookup bằng sampling thích ứng. Không cộng khoảng cách thẳng giữa endpoint thay arc length.
- Mỗi chunk nhận start/end position, tangent, cross-section, elevation, road style; mesh road, shoulder, collider, fence đều dùng cùng frame tuyến. Kiểm tra C0/C1 seam, normal và UV nối tiếp. Tránh twisting frame, giao cắt route, hố vô tình, collision gap. Nếu seed thất bại, retry deterministic có giới hạn và fallback an toàn trong game.
- Road width làm việc 5.5–6.5 m, shoulder 0.6–1.0 m mỗi bên; điều chỉnh theo hình ảnh và test xe, không coi là kích thước nguyên tác. Đường gồ ghề ở M2 bằng profile mặt đường/patch và collision phù hợp, không tạo vật cản buộc ra khỏi xe.
- Hai hàng rào liên tục theo road edge, thiết kế cũ, thay đổi bề mặt theo profile nhưng không có gap gameplay. Trong Story chỉ tương tác trong cabin. Rừng phía ngoài là visual-only, không cần collider riêng cho mọi cây. Hồ M5 là đặc trưng cố định; mặt nước ở ngoài giới hạn playable, không sinh đường xuyên hồ.
- Route projection theo segment gần chunk hiện tại, xử lý rollback/reverse đúng; không nhảy sang route branch gần về không gian. Event trigger dùng maxRouteS crossing + ledger. Trip meter ghi tổng khoảng cách thật xe di chuyển; routeS không tăng khi quay vòng. Hướng xe được giới hạn phù hợp map hư cấu, không yêu cầu replay tuyến khi người chơi mắc lỗi kỹ thuật.

## C. Rừng đẹp, không đơn điệu
Near layer: thân cây model, rễ, cỏ, bụi rậm, đá, lá trên mặt đất; foreground silhouettes có hình dáng riêng. Mid layer: mesh instanced nhiều biến thể, phân cụm cây theo noise chứ không rải đều. Far layer: canopy silhouettes, fog và billboard hợp góc nhìn; không để người chơi thấy billboard vuông. Tạo micro-biome: thông, rừng hỗn hợp, khoảng trống, cây già, lớp cỏ ẩm; phân biệt từng dặm bằng mật độ, cao độ, vật liệu và độ sâu, không chỉ đổi màu fog. Tránh lặp pattern dễ nhận ra, giữ landmark đặc trưng. Hàng rào gần có mesh chi tiết; dùng instancing/reuse geometry/material cho đoạn lặp.

## D. Streaming và transitions
- Load trước 3 chunk, giữ 2 chunk phía sau và current chunk làm giá trị khởi điểm; adjust theo tốc độ và thời gian build thực đo. Asset critical trước decoration. Hysteresis tránh thrash. Worker tính spline/placement nếu stack hỗ trợ; main thread budget cho upload.
- Không có loading screen giữa dặm. Nếu chunk chưa sẵn, director xử lý một cách an toàn trước khi camera nhìn thấy khoảng trống; ghi diagnostic. Không kéo camera bất chợt hay cố tình tạo stutter như VHS.
- Pooling/reuse instanced meshes, release geometry/material/texture có ownership/refcount; tránh dispose asset dùng chung. Có memory budget và debug chunk IDs. Nếu floating precision vấn đề, dùng origin rebasing có kiểm thử đồng bộ physics/camera/audio, routeS vẫn canonical.
- Environment blend 50–150 m vùng biên (tham số tuning), duy trì sự kiện cần đột biến đúng mốc. Không blend bỏ mất đặc trưng M5, M6. Không hiện thông báo mile trên HUD. Audio dùng cùng transition weights.

## E. Test gate
Chạy headless/unit nếu có: ít nhất 20 seed khác nhau, arc length, seam gap/tangent, self-intersection, fence continuity, road slope/curvature, lake placement, deterministic signatures. Smoke test ít nhất 3 seed trong preview từ đầu đến cuối bằng debug traversal; test drive riêng không thay thế visual test. Ghi peak active chunk, thời gian build/upload, frame hitches và disposal. Kiểm thử reverse, restart, tab background. Không giả báo cáo nếu không chạy được.

## Prompt Gemini
```text
Implement Phase 04: a deterministic 1:1 procedural road in the existing game. Build the full 17,702.784 m eleven-mile route plus a 1,000 m final segment, with arc-length measurement, continuous road and collision meshes, 93 logical chunks, seeded scenery and persistent route-progress tracking. Generate coherent terrain and layered forest, continuous fences, and the unique lake environment, all constrained by per-mile profiles. Keep decorative forest non-playable and do not spawn collectible roadside items in Story Mode. Stream ahead asynchronously and reuse resources so the player never sees chunk seams or loading screens. Preserve the integrated cockpit and vehicle dynamics. Run generator tests over at least 20 seeds when possible and measure actual chunk performance; report failures and assumptions. Stop after this phase is validated.
```
