//! 播放控制图标，路径与托盘弹窗（`src/views/TrayPopup/icons.ts`）一致
//!
//! 运行时绘制，因此不必为每种 DPI 和深浅色各存一份图片

/// 24×24 坐标系内的若干凸多边形，顶点在屏幕上按顺时针排列
pub type Glyph = &'static [&'static [(f32, f32)]];

pub const PREVIOUS: Glyph = &[
    &[(6.0, 6.0), (8.0, 6.0), (8.0, 18.0), (6.0, 18.0)],
    &[(9.5, 12.0), (18.0, 6.0), (18.0, 18.0)],
];
pub const PLAY: Glyph = &[&[(8.0, 5.0), (19.0, 12.0), (8.0, 19.0)]];
pub const PAUSE: Glyph = &[
    &[(6.0, 5.0), (10.0, 5.0), (10.0, 19.0), (6.0, 19.0)],
    &[(14.0, 5.0), (18.0, 5.0), (18.0, 19.0), (14.0, 19.0)],
];
pub const NEXT: Glyph = &[
    &[(6.0, 6.0), (14.5, 12.0), (6.0, 18.0)],
    &[(16.0, 6.0), (18.0, 6.0), (18.0, 18.0), (16.0, 18.0)],
];

/// 每个像素在每个方向上的采样数
const SAMPLES: usize = 4;

/// 绘制成 `size`×`size` 的 BGRA 像素：颜色为灰度 `shade`，alpha 为覆盖率
///
/// 只取坐标系中间的 16×16：四周是留白，而 16、32 像素时直边正好落在像素边界上
pub fn render(glyph: Glyph, size: usize, shade: u8) -> Vec<u8> {
    let step = 16.0 / (size * SAMPLES) as f32;
    let at = |sample: usize| (sample as f32 + 0.5).mul_add(step, 4.0);

    (0..size * size)
        .flat_map(|pixel| {
            let (left, top) = (pixel % size * SAMPLES, pixel / size * SAMPLES);
            let hits = (0..SAMPLES * SAMPLES)
                .filter(|sample| {
                    covers(
                        glyph,
                        at(left + sample % SAMPLES),
                        at(top + sample / SAMPLES),
                    )
                })
                .count();
            [
                shade,
                shade,
                shade,
                (hits * 255 / (SAMPLES * SAMPLES)) as u8,
            ]
        })
        .collect()
}

fn covers(glyph: Glyph, x: f32, y: f32) -> bool {
    glyph.iter().any(|polygon| {
        let ends = polygon.iter().cycle().skip(1);
        polygon
            .iter()
            .zip(ends)
            .all(|(a, b)| (b.0 - a.0) * (y - a.1) >= (b.1 - a.1) * (x - a.0))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alpha(glyph: Glyph) -> Vec<Vec<u8>> {
        render(glyph, 16, 255)
            .chunks(16 * 4)
            .map(|row| row.chunks(4).map(|pixel| pixel[3]).collect())
            .collect()
    }

    #[test]
    fn glyphs_are_drawn_where_their_paths_are() {
        for (y, row) in alpha(PAUSE).iter().enumerate() {
            for (x, &alpha) in row.iter().enumerate() {
                let inside = (1..15).contains(&y) && ((2..6).contains(&x) || (10..14).contains(&x));
                assert_eq!(alpha, if inside { 255 } else { 0 }, "({x}, {y})");
            }
        }

        // 三角形的尖端在右侧
        let play = alpha(PLAY);
        assert_eq!((play[8][5], play[1][13], play[14][13]), (255, 0, 0));

        let mut mirrored = alpha(NEXT);
        mirrored.iter_mut().for_each(|row| row.reverse());
        assert_eq!(alpha(PREVIOUS), mirrored);
    }
}
