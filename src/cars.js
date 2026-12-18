// Original Apex GP teams, drivers and car setups (config/cars.json).
// All names, liveries and performance profiles are fiction.

import carsData from '../config/cars.json' with { type: 'json' };
import physicsConfig from '../config/physics.json' with { type: 'json' };
import { applyCarSetup } from './physics.js';

export const CARS = carsData.cars;

const byId = new Map(CARS.map((c) => [c.id, c]));

export function carById(id) {
  return byId.get(id) || CARS[0];
}

export function carIndex(id) {
  const i = CARS.findIndex((c) => c.id === id);
  return i >= 0 ? i : 0;
}

/** Physics config for a car (base config + its setup modifiers). */
export function carPhysicsConfig(car, base = physicsConfig) {
  return applyCarSetup(base, car);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Five 0..1 stat bars for the garage UI. */
export function carStats(car) {
  const m = car.mods;
  return [
    { key: 'power', label: 'Power', value: clamp01((m.power - 0.97) / 0.08) },
    { key: 'grip', label: 'Grip', value: clamp01((m.grip - 0.97) / 0.07) },
    { key: 'aero', label: 'Aero', value: clamp01((m.aero - 0.95) / 0.1) },
    { key: 'brake', label: 'Brakes', value: clamp01((m.brake - 0.97) / 0.08) },
    { key: 'weight', label: 'Agility', value: clamp01((1.02 - m.weight) / 0.05) },
  ];
}

export function carRating(car) {
  const stats = carStats(car);
  const avg = stats.reduce((s, x) => s + x.value, 0) / stats.length;
  return Math.round(70 + avg * 22);
}

/** Deterministic rival line-up for Grand Prix mode (excludes the player's car). */
export function rivalCars(playerCarId) {
  const others = CARS.filter((c) => c.id !== playerCarId);
  // Spread the field: quicker-rated cars slightly ahead, but all are close.
  // Pole sitter is quickest, then the field spreads out by roughly 0.8% a row.
  return others.slice(0, 5).map((car, i) => ({
    car,
    pace: 0.985 - i * 0.008 + (carRating(car) - 85) * 0.001,
    grid: i,
  }));
}
