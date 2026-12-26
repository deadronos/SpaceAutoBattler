import { test, expect } from '@playwright/test';

const VIEWPORT = { width: 1280, height: 720 } as const;

test.describe('Star occlusion', () => {
  test('a planet should occlude the star when camera rotated into alignment', async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
    page.on('console', (msg) => {
      console.log(`[Browser Console] [${msg.type()}] ${msg.text()}`);
    });
    await page.goto('/spaceautobattler.html?copilot_debug=1');

    // Wait for the star debug overlay that provides the projected screen position
    await page.waitForSelector('#copilot-star-screen-indicator', { timeout: 15000 });

    // Pause simulation to make results deterministic
    const pauseButton = page.getByRole('button', { name: 'Pause' });
    if (await pauseButton.isVisible()) {
      await pauseButton.click();
      await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
    }

    // Read the star screen position from the debug overlay
    const starPos = await page.evaluate(() => {
      const el = document.getElementById('copilot-star-screen-indicator');
      if (!el) return null;
      const attr = el.getAttribute('data-copilot-screen-pos');
      if (!attr) return null;
      const parts = attr.split(',').map((p) => Number(p));
      if (parts.length < 2) return null;
      return { x: parts[0], y: parts[1] };
    });

    expect(starPos).not.toBeNull();

    // Helper to probe a small grid around the star projection and detect
    // any darker pixel (planet occlusion). Returns true if found.
    const probeForDarkPixel = async (pxX: number, pxY: number, radius = 120, step = 6) => {
      return await page.evaluate(
        async (args: { cx: number; cy: number; r: number; s: number }) => {
          try {
            const { cx, cy, r, s } = args;
            const canvas = document.querySelector('canvas');
            if (!canvas) {
              console.log(`[probe debug] Canvas NOT found!`);
              return false;
            }
            const clientW = (canvas as HTMLCanvasElement).clientWidth || canvas.width || 1;
            const dpr =
              (canvas as HTMLCanvasElement).width / clientW || window.devicePixelRatio || 1;
            const deviceX = Math.floor(cx * dpr);
            const deviceY = Math.floor((canvas as HTMLCanvasElement).height - 1 - cy * dpr);

            // Try webgl2 first, then webgl
            let gl: any = null;
            try {
              gl = canvas.getContext('webgl2');
            } catch (e) {
              console.log(`[probe debug] getContext(webgl2) threw: ${String(e)}`);
            }
            if (!gl) {
              try {
                gl = canvas.getContext('webgl');
              } catch (e) {
                console.log(`[probe debug] getContext(webgl) threw: ${String(e)}`);
              }
            }

            if (!gl) {
              console.log(`[probe debug] WebGL context NOT found!`);
              return false;
            }

            try {
              const attrs = gl.getContextAttributes();
              console.log(
                `[probe debug] WebGL attrs: preserveDrawingBuffer=${attrs.preserveDrawingBuffer}`,
              );
            } catch (e) {
              console.log(`[probe debug] failed to get context attributes: ${String(e)}`);
            }

            const buffer = new Uint8Array(4);
            // Luminance helper
            const lum = (rr: number, gg: number, bb: number) =>
              0.2126 * rr + 0.7152 * gg + 0.0722 * bb;

            for (let dx = -r; dx <= r; dx += s) {
              for (let dy = -r; dy <= r; dy += s) {
                const x = deviceX + dx;
                const y = deviceY + dy;
                if (
                  x < 0 ||
                  y < 0 ||
                  x >= (canvas as HTMLCanvasElement).width ||
                  y >= (canvas as HTMLCanvasElement).height
                )
                  continue;
                try {
                  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
                } catch (e) {
                  console.log(`[probe debug] readPixels threw: ${String(e)}`);
                  continue;
                }
                const r0 = buffer![0]!;
                const g0 = buffer![1]!;
                const b0 = buffer![2]!;
                const a0 = buffer![3]!;
                const l = lum(r0, g0, b0);
                if (dx === -2 && dy === -2) {
                  console.log(
                    `[probe debug] sample pixel at deviceX=${x},deviceY=${y}: RGBA=(${r0},${g0},${b0},${a0}), L=${l.toFixed(1)}`,
                  );
                }
                // Treat low-luminance pixels as occluders (planet/ship dark)
                if (a0 > 0 && l < 40) {
                  console.log(
                    `[probe debug] FOUND dark occluding pixel at offset (${dx},${dy}): RGBA=(${r0},${g0},${b0},${a0}), L=${l.toFixed(1)}`,
                  );
                  return true;
                }
              }
            }
            return false;
          } catch (e) {
            console.log(`[probe debug] Outer catch caught: ${String(e)}`);
            return false;
          }
        },
        { cx: pxX, cy: pxY, r: radius, s: step },
      );
    };

    // Try rotating the camera by several deltas until we detect an occluding pixel.
    const rotationCandidates = [-35, -25, -15, -10, 0, 10, 15, 25, 35];
    let occluded = false;

    for (const deg of rotationCandidates) {
      // Request camera rotation in degrees via debug helper; StarDisk applies
      // the rotation inside the render loop when debug hooks are present.
      await page.evaluate((d) => {
        try {
          (window as any).__copilot_rotateCameraDeltaDeg = d;
        } catch {}
      }, deg);
      // Allow a couple frames to render after rotation
      await page.waitForTimeout(250);

      // Read the updated star screen position from the debug overlay
      const currentStarPos = await page.evaluate(() => {
        const el = document.getElementById('copilot-star-screen-indicator');
        if (!el) return null;
        const attr = el.getAttribute('data-copilot-screen-pos');
        if (!attr) return null;
        const parts = attr.split(',').map((p) => Number(p));
        if (parts.length < 2) return null;
        return { x: parts[0], y: parts[1] };
      });

      if (
        !currentStarPos ||
        typeof currentStarPos.x !== 'number' ||
        typeof currentStarPos.y !== 'number'
      ) {
        console.log(`Rot ${deg} deg: Invalid star position`);
        break;
      }
      // Probe for occluding dark pixel near star projection
      const found = await probeForDarkPixel(currentStarPos.x, currentStarPos.y, 140, 6);
      console.log(
        `Rot ${deg} deg: star position = ${currentStarPos.x.toFixed(1)}, ${currentStarPos.y.toFixed(1)}, found dark pixel = ${found}`,
      );
      if (found) {
        occluded = true;
        break;
      }
    }

    expect(occluded).toBe(true);
  });
});
