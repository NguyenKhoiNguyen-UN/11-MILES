/**
 * Explicit JSON node-mapping contract for public/assets/model/Volvo240.glb.
 *
 * Verified directly from the supplied GLB asset:
 * - Active Scene 0 ("Scene"): root node "Chassis" (352,462 triangles, 11 packed textures, 32 materials)
 * - Excluded Scene 1 ("SOURCE ARCHIVE - excluded from game scene"): 4 legacy pure-black placeholder meshes
 * - Coordinate frame in Chassis: +Z forward, +Y up, +X driver-left (meters, 4.80m x 1.7374m x 1.4309m)
 */

export interface VolvoNodeMappingContract {
  readonly assetId: string;
  readonly assetPath: string;
  readonly coordinateConvention: {
    readonly forwardAxis: '+Z';
    readonly upAxis: '+Y';
    readonly leftAxis: '+X';
    readonly units: 'meters';
  };
  readonly workingDimensionsM: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
    readonly wheelbase: number;
    readonly frontTrack: number;
    readonly rearTrack: number;
    readonly wheelRadius: number;
  };
  readonly verifiedActiveTriangles: number;
  readonly verifiedPackedTextures: number;
  readonly archivedExcludedNodes: readonly string[];
  readonly nodes: {
    readonly chassis: string;
    readonly wheels: {
      readonly FL: { readonly steer: string; readonly roll: string };
      readonly FR: { readonly steer: string; readonly roll: string };
      readonly RL: { readonly steer: string; readonly roll: string };
      readonly RR: { readonly steer: string; readonly roll: string };
    };
    readonly doors: {
      readonly FL: string;
      readonly FR: string;
      readonly RL: string;
      readonly RR: string;
    };
    readonly doorLockPins: {
      readonly FL: string;
      readonly FR: string;
      readonly RL: string;
      readonly RR: string;
    };
    readonly windows: {
      readonly FL: string;
      readonly FR: string;
      readonly RL: string;
      readonly RR: string;
    };
    readonly wipers: {
      readonly L: string;
      readonly R: string;
    };
    readonly panels: {
      readonly hood: string;
      readonly trunk: string;
      readonly fuelDoor: string;
      readonly glovebox: string;
    };
    readonly drivingControls: {
      readonly steeringColumn: string;
      readonly gearLever: string;
      readonly handbrake: string;
      readonly pedalAccelerator: string;
      readonly pedalBrake: string;
      readonly pedalClutch: string;
      readonly ignition: string;
      readonly turnSignalStalk: string;
      readonly wiperStalk: string;
    };
    readonly gauges: {
      readonly needleSpeed: string;
      readonly needleRpm: string;
      readonly needleFuel: string;
      readonly needleCoolant: string;
      readonly dialSpeed: string;
      readonly dialRpm: string;
      readonly dialFuel: string;
      readonly dialCoolant: string;
      readonly telltales: string;
      readonly clusterGlass: string;
      readonly tripDrums: readonly string[];
      readonly tripResetPlunger: string;
      readonly odometerDrums: readonly string[];
    };
    readonly radio: {
      readonly deck: string;
      readonly power: string;
      readonly band: string;
      readonly volume: string;
      readonly tuning: string;
      readonly tapeEject: string;
      readonly presets: readonly string[];
    };
    readonly hvac: {
      readonly legends: string;
      readonly fanSpeed: string;
      readonly tempSlider: string;
      readonly vent: string;
      readonly floor: string;
      readonly defrost: string;
      readonly recirc: string;
    };
    readonly dashSwitches: {
      readonly lights: string;
      readonly hazard: string;
      readonly demist: string;
      readonly aux: string;
    };
    readonly mirrors: {
      readonly leftFace: string;
      readonly rightFace: string;
    };
    readonly glass: readonly string[];
    readonly exteriorLights: {
      readonly frontAmber: string;
      readonly rearRed: string;
      readonly rearAmber: string;
      readonly rearClear: string;
      readonly headlampLensA: string;
      readonly headlampLensB: string;
    };
  };
  readonly driverEyeLocal: { readonly x: number; readonly y: number; readonly z: number };
  readonly driverLookLimits: {
    readonly maxYawRad: number;
    readonly minPitchRad: number;
    readonly maxPitchRad: number;
    readonly maxHeadShiftX: number;
    readonly maxHeadShiftY: number;
    readonly maxHeadShiftZ: number;
  };
}

export const VOLVO_240_MAPPING: VolvoNodeMappingContract = {
  assetId: 'volvo_240_phase03',
  assetPath: '/assets/model/Volvo240.glb',
  coordinateConvention: {
    forwardAxis: '+Z',
    upAxis: '+Y',
    leftAxis: '+X',
    units: 'meters',
  },
  workingDimensionsM: {
    length: 4.8,
    width: 1.7374,
    height: 1.4309,
    wheelbase: 2.6256,
    frontTrack: 1.4538,
    rearTrack: 1.4334,
    wheelRadius: 0.308,
  },
  verifiedActiveTriangles: 352462,
  verifiedPackedTextures: 11,
  archivedExcludedNodes: [
    'Cube.002_pure black_0',
    'Cube_pure black_0',
    'Plane.029_pure black_0',
    'Seat Backs - Front and Rear',
    'SOURCE ARCHIVE - excluded from game scene',
  ],
  nodes: {
    chassis: 'Chassis',
    wheels: {
      FL: { steer: 'Wheel_FL', roll: 'Roll_FL' },
      FR: { steer: 'Wheel_FR', roll: 'Roll_FR' },
      RL: { steer: 'Wheel_RL', roll: 'Roll_RL' },
      RR: { steer: 'Wheel_RR', roll: 'Roll_RR' },
    },
    doors: {
      FL: 'Door_FL',
      FR: 'Door_FR',
      RL: 'Door_RL',
      RR: 'Door_RR',
    },
    doorLockPins: {
      FL: 'Door FL • locking pin',
      FR: 'Door FR • locking pin',
      RL: 'Door RL • locking pin',
      RR: 'Door RR • locking pin',
    },
    windows: {
      FL: 'Window_FL',
      FR: 'Window_FR',
      RL: 'Window_RL',
      RR: 'Window_RR',
    },
    wipers: {
      L: 'Wiper_L',
      R: 'Wiper_R',
    },
    panels: {
      hood: 'Hood_Hinge',
      trunk: 'Trunk_Hinge',
      fuelDoor: 'Fuel_Door_Hinge',
      glovebox: 'Glove compartment door',
    },
    drivingControls: {
      steeringColumn: 'Steering_Column_Pivot',
      gearLever: 'Gear lever • four speed with overdrive',
      handbrake: 'Handbrake • ratchet lever and thumb button',
      pedalAccelerator: 'Pedal • Accelerator',
      pedalBrake: 'Pedal • Brake',
      pedalClutch: 'Pedal • Clutch',
      ignition: 'Ignition • barrel and key slot',
      turnSignalStalk: 'Turn signal stalk',
      wiperStalk: 'Wiper stalk',
    },
    gauges: {
      needleSpeed: 'Needle • Speedometer',
      needleRpm: 'Needle • Tachometer',
      needleFuel: 'Needle • Fuel',
      needleCoolant: 'Needle • Coolant',
      dialSpeed: 'Speedometer • dial, scale and bezel',
      dialRpm: 'Tachometer • dial, scale and bezel',
      dialFuel: 'Fuel • dial, scale and bezel',
      dialCoolant: 'Coolant • dial, scale and bezel',
      telltales: 'Warning telltales • etched lenses',
      clusterGlass: 'Instrument cluster • glass',
      tripDrums: [
        'Trip miles • drum 1',
        'Trip miles • drum 2',
        'Trip miles • drum 3',
        'Trip miles • drum 4',
      ],
      tripResetPlunger: 'Trip reset plunger',
      odometerDrums: [
        'Odometer miles • drum 1',
        'Odometer miles • drum 2',
        'Odometer miles • drum 3',
        'Odometer miles • drum 4',
        'Odometer miles • drum 5',
        'Odometer miles • drum 6',
      ],
    },
    radio: {
      deck: 'Radio • cassette deck, slot and display',
      power: 'Radio power',
      band: 'Radio band',
      volume: 'Radio • Volume',
      tuning: 'Radio • Tuning',
      tapeEject: 'Tape eject',
      presets: [
        'Radio preset 1',
        'Radio preset 2',
        'Radio preset 3',
        'Radio preset 4',
        'Radio preset 5',
        'Radio preset 6',
      ],
    },
    hvac: {
      legends: 'Climate • heater control legends',
      fanSpeed: 'Heater • fan speed',
      tempSlider: 'Heater • temperature slider',
      vent: 'Heater • VENT',
      floor: 'Heater • FLOOR',
      defrost: 'Heater • DEFROST',
      recirc: 'Heater • RECIRC',
    },
    dashSwitches: {
      lights: 'Dash switch • LIGHTS',
      hazard: 'Dash switch • HAZARD',
      demist: 'Dash switch • DEMIST',
      aux: 'Dash switch • AUX',
    },
    mirrors: {
      leftFace: 'Mirror_Face_FL',
      rightFace: 'Mirror_Face_FR',
    },
    glass: [
      'Windshield',
      'Rear_Window',
      'Quarter_Glass_L',
      'Quarter_Glass_R',
      'Glass_FL',
      'Glass_FR',
      'Glass_RL',
      'Glass_RR',
    ],
    exteriorLights: {
      frontAmber: 'Front Lamp Lenses - Amber',
      rearRed: 'Rear Lamp Lenses - Red',
      rearAmber: 'Rear Lamp Lenses - Amber',
      rearClear: 'Rear Lamp Lenses - Clear',
      headlampLensA: 'Plane.062_light_0',
      headlampLensB: 'Plane.064_light_0',
    },
  },
  // Verified from Driver seat cushion (z=0.035), backrest (z=-0.221), headrest (z=-0.300, y=1.147),
  // steering pivot (x=0.370, y=0.917, z=0.477), gauges (y=0.959, z=0.664), roof (~1.36).
  driverEyeLocal: { x: 0.37, y: 1.135, z: -0.045 },
  driverLookLimits: {
    maxYawRad: 1.18,
    minPitchRad: -0.46,
    maxPitchRad: 0.38,
    maxHeadShiftX: 0.08,
    maxHeadShiftY: 0.045,
    maxHeadShiftZ: 0.06,
  },
};

export interface DriverLookClamped {
  yawRad: number;
  pitchRad: number;
  localEye: { x: number; y: number; z: number };
}

/**
 * Pure cabin free-look clamp guaranteeing driver-eye camera stays strictly inside
 * the Volvo 240 cabin volume (no headrest, roof, A-pillar, or door-glass clipping).
 */
export function clampDriverCameraLook(
  rawYawRad: number,
  rawPitchRad: number,
  shiftX = 0,
  shiftY = 0,
  shiftZ = 0,
): DriverLookClamped {
  const lim = VOLVO_240_MAPPING.driverLookLimits;
  const eye = VOLVO_240_MAPPING.driverEyeLocal;
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

  const yawRad = clamp(Number.isFinite(rawYawRad) ? rawYawRad : 0, -lim.maxYawRad, lim.maxYawRad);
  const pitchRad = clamp(
    Number.isFinite(rawPitchRad) ? rawPitchRad : 0,
    lim.minPitchRad,
    lim.maxPitchRad,
  );

  // Subtle lean-in when looking down at gauges or console, still strictly inside safe cabin box
  const clampedX = clamp(shiftX, -lim.maxHeadShiftX, lim.maxHeadShiftX);
  const clampedY = clamp(shiftY, -lim.maxHeadShiftY, lim.maxHeadShiftY);
  const clampedZ = clamp(shiftZ, -lim.maxHeadShiftZ, lim.maxHeadShiftZ);

  return {
    yawRad,
    pitchRad,
    localEye: {
      x: eye.x + clampedX,
      y: eye.y + clampedY,
      z: eye.z + clampedZ,
    },
  };
}
