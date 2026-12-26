import { describe, it, expect, afterEach, vi } from 'vite-plus/test';
import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import {
  applyHullTint,
  cloneShipSceneWithMaterials,
  disposeClonedMaterials,
  useShipModel,
  type HullMaterial,
} from '../../src/components/ship/ShipModel.js';
import {
  updateThrusterIntensity,
  type ThrusterMaterialEntry,
} from '../../src/hooks/useShipThrusters.js';

let mockedGltfScene: Group | null = null;

vi.mock('@react-three/drei', () => ({
  useGLTF: Object.assign(
    () => ({
      scene: mockedGltfScene,
    }),
    { setDecoderPath: vi.fn() },
  ),
}));

afterEach(() => {
  cleanup();
  mockedGltfScene = null;
  vi.clearAllMocks();
});

function createSourceShipScene(): {
  sourceScene: Group;
  hullGeometry: BoxGeometry;
  engineGeometry: BoxGeometry;
  hullTexture: Texture;
  hullMaterial: MeshStandardMaterial;
  trimMaterial: MeshStandardMaterial;
  engineMaterial: MeshStandardMaterial;
} {
  const sourceScene = new Group();
  const hullGeometry = new BoxGeometry(1, 1, 2);
  const engineGeometry = new BoxGeometry(0.4, 0.4, 0.6);
  const hullTexture = new Texture();

  const hullMaterial = new MeshStandardMaterial({
    color: new Color('#cccccc'),
    emissive: new Color('#000000'),
    map: hullTexture,
  });
  const trimMaterial = new MeshStandardMaterial({
    color: new Color('#888888'),
    emissive: new Color('#111111'),
    map: hullTexture,
  });
  const engineMaterial = new MeshStandardMaterial({
    color: new Color('#222222'),
    emissive: new Color('#3399ff'),
    emissiveIntensity: 0.8,
  });

  const hullMesh = new Mesh(hullGeometry, hullMaterial);
  hullMesh.name = 'HullMain';
  const multiMatMesh = new Mesh(hullGeometry, [hullMaterial, trimMaterial]);
  multiMatMesh.name = 'HullArmor';
  const engineMesh = new Mesh(engineGeometry, engineMaterial);
  engineMesh.name = 'Main_Engine_L';

  sourceScene.add(hullMesh, multiMatMesh, engineMesh);

  return {
    sourceScene,
    hullGeometry,
    engineGeometry,
    hullTexture,
    hullMaterial,
    trimMaterial,
    engineMaterial,
  };
}

describe('ShipModel per-instance material cloning', () => {
  it('clones single and array Mesh.material per instance while sharing geometries and textures', () => {
    const {
      sourceScene,
      hullGeometry,
      engineGeometry,
      hullTexture,
      hullMaterial,
      trimMaterial,
      engineMaterial,
    } = createSourceShipScene();

    const first = cloneShipSceneWithMaterials(sourceScene);
    const second = cloneShipSceneWithMaterials(sourceScene);

    const firstHull = first.scene.getObjectByName('HullMain') as Mesh;
    const secondHull = second.scene.getObjectByName('HullMain') as Mesh;
    const firstArmor = first.scene.getObjectByName('HullArmor') as Mesh;
    const secondArmor = second.scene.getObjectByName('HullArmor') as Mesh;
    const firstEngine = first.scene.getObjectByName('Main_Engine_L') as Mesh;
    const secondEngine = second.scene.getObjectByName('Main_Engine_L') as Mesh;

    // Geometries stay shared with source cache
    expect(firstHull.geometry).toBe(hullGeometry);
    expect(secondHull.geometry).toBe(hullGeometry);
    expect(firstEngine.geometry).toBe(engineGeometry);
    expect(secondEngine.geometry).toBe(engineGeometry);

    // Single materials are cloned per instance
    expect(firstHull.material).not.toBe(hullMaterial);
    expect(secondHull.material).not.toBe(hullMaterial);
    expect(firstHull.material).not.toBe(secondHull.material);

    // Array materials are cloned per instance and preserve intra-instance sharing
    const firstArmorMats = firstArmor.material as MeshStandardMaterial[];
    const secondArmorMats = secondArmor.material as MeshStandardMaterial[];
    expect(Array.isArray(firstArmorMats)).toBe(true);
    expect(firstArmorMats[0]).toBe(firstHull.material);
    expect(firstArmorMats[1]).not.toBe(trimMaterial);
    expect(firstArmorMats[1]).not.toBe(secondArmorMats[1]);

    // Engine materials are isolated per instance
    expect(firstEngine.material).not.toBe(engineMaterial);
    expect(secondEngine.material).not.toBe(engineMaterial);
    expect(firstEngine.material).not.toBe(secondEngine.material);

    // Shared textures remain identical references
    expect((firstHull.material as MeshStandardMaterial).map).toBe(hullTexture);
    expect((secondHull.material as MeshStandardMaterial).map).toBe(hullTexture);
    expect(firstArmorMats[1]!.map).toBe(hullTexture);

    // Exactly 3 unique materials cloned per instance (hull, trim, engine)
    expect(first.clonedMaterials).toHaveLength(3);
    expect(second.clonedMaterials).toHaveLength(3);
  });

  it('isolates applyHullTint mutations between ship instances of the same hull', () => {
    const { sourceScene, hullMaterial } = createSourceShipScene();
    const shipA = cloneShipSceneWithMaterials(sourceScene);
    const shipB = cloneShipSceneWithMaterials(sourceScene);

    const matA = (shipA.scene.getObjectByName('HullMain') as Mesh).material as MeshStandardMaterial;
    const matB = (shipB.scene.getObjectByName('HullMain') as Mesh).material as MeshStandardMaterial;

    const hullMaterialsA: HullMaterial[] = [
      {
        material: matA,
        originalColor: matA.color.clone(),
        originalEmissive: matA.emissive.clone(),
      },
    ];
    const hullMaterialsB: HullMaterial[] = [
      {
        material: matB,
        originalColor: matB.color.clone(),
        originalEmissive: matB.emissive.clone(),
      },
    ];

    const originalHex = hullMaterial.color.getHex();

    // Ship A drops shields -> tinted blue; Ship B keeps full shields -> stays untinted
    applyHullTint(hullMaterialsA, 0.0, new Color('#3b82f6'), 0.15, 0.5);
    applyHullTint(hullMaterialsB, 1.0, new Color('#ef4444'), 0.15, 0.5);

    expect(matA.color.getHex()).not.toBe(originalHex);
    expect(matB.color.getHex()).toBe(originalHex);
    expect(hullMaterial.color.getHex()).toBe(originalHex);
  });

  it('isolates updateThrusterIntensity mutations between ship instances of the same hull', () => {
    const { sourceScene, engineMaterial } = createSourceShipScene();
    const shipA = cloneShipSceneWithMaterials(sourceScene);
    const shipB = cloneShipSceneWithMaterials(sourceScene);

    const engineMatA = (shipA.scene.getObjectByName('Main_Engine_L') as Mesh)
      .material as MeshStandardMaterial;
    const engineMatB = (shipB.scene.getObjectByName('Main_Engine_L') as Mesh)
      .material as MeshStandardMaterial;

    const thrusterA: ThrusterMaterialEntry[] = [
      {
        material: engineMatA,
        baseEmissive: engineMatA.emissive.clone(),
        baseIntensity: 0.8,
      },
    ];
    const thrusterB: ThrusterMaterialEntry[] = [
      {
        material: engineMatB,
        baseEmissive: engineMatB.emissive.clone(),
        baseIntensity: 0.8,
      },
    ];

    const scratch = new Color();
    updateThrusterIntensity(thrusterA, 1.0, 0.8, 1.2, scratch);
    updateThrusterIntensity(thrusterB, 0.0, 0.8, 1.2, scratch);

    expect(engineMatA.emissiveIntensity).toBeCloseTo(2.0);
    expect(engineMatB.emissiveIntensity).toBeCloseTo(0.8);
    expect(engineMaterial.emissiveIntensity).toBeCloseTo(0.8);
    expect(engineMatA.emissive.b).toBeGreaterThan(engineMatB.emissive.b);
  });

  it('disposes cloned materials cleanly without disposing shared geometries, textures, or source materials', () => {
    const {
      sourceScene,
      hullGeometry,
      engineGeometry,
      hullTexture,
      hullMaterial,
      trimMaterial,
      engineMaterial,
    } = createSourceShipScene();

    const hullGeoDispose = vi.spyOn(hullGeometry, 'dispose');
    const engineGeoDispose = vi.spyOn(engineGeometry, 'dispose');
    const textureDispose = vi.spyOn(hullTexture, 'dispose');
    const srcHullDispose = vi.spyOn(hullMaterial, 'dispose');
    const srcTrimDispose = vi.spyOn(trimMaterial, 'dispose');
    const srcEngineDispose = vi.spyOn(engineMaterial, 'dispose');

    const cloned = cloneShipSceneWithMaterials(sourceScene);
    const clonedDisposeSpies = cloned.clonedMaterials.map((m) => vi.spyOn(m, 'dispose'));

    disposeClonedMaterials(cloned.clonedMaterials);

    for (const spy of clonedDisposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    expect(hullGeoDispose).not.toHaveBeenCalled();
    expect(engineGeoDispose).not.toHaveBeenCalled();
    expect(textureDispose).not.toHaveBeenCalled();
    expect(srcHullDispose).not.toHaveBeenCalled();
    expect(srcTrimDispose).not.toHaveBeenCalled();
    expect(srcEngineDispose).not.toHaveBeenCalled();
  });

  it('disposes cloned materials on useShipModel unmount without disposing source textures or geometries', () => {
    const { sourceScene, hullGeometry, hullTexture, hullMaterial } = createSourceShipScene();
    mockedGltfScene = sourceScene;

    const geoDispose = vi.spyOn(hullGeometry, 'dispose');
    const texDispose = vi.spyOn(hullTexture, 'dispose');
    const srcMatDispose = vi.spyOn(hullMaterial, 'dispose');

    const mountedScenes: Array<Group | null> = [];
    function TestShip({ hull }: { hull: string }): React.ReactElement | null {
      const { scene } = useShipModel(hull);
      mountedScenes.push(scene);
      return null;
    }

    const renderedA = render(<TestShip hull="fighter" />);
    const renderedB = render(<TestShip hull="fighter" />);

    const sceneA = mountedScenes[0]!;
    const sceneB = mountedScenes[1]!;
    const matA = (sceneA.getObjectByName('HullMain') as Mesh).material as MeshStandardMaterial;
    const matB = (sceneB.getObjectByName('HullMain') as Mesh).material as MeshStandardMaterial;
    expect(matA).not.toBe(matB);

    const matADispose = vi.spyOn(matA, 'dispose');
    const matBDispose = vi.spyOn(matB, 'dispose');

    renderedA.unmount();

    expect(matADispose).toHaveBeenCalledTimes(1);
    expect(matBDispose).not.toHaveBeenCalled();
    expect(geoDispose).not.toHaveBeenCalled();
    expect(texDispose).not.toHaveBeenCalled();
    expect(srcMatDispose).not.toHaveBeenCalled();

    renderedB.unmount();
    expect(matBDispose).toHaveBeenCalledTimes(1);
  });
});
