// Original Apex GP teams, drivers and car setups (config/cars.json).
// All names, liveries and performance profiles are fiction.
//
// Twenty cars: ten two-car teams. Every car has a `teammate` link so Grand Prix
// mode can run a full 20-car grid and coordinate each driver with their partner.

import carsData from '../config/cars.json' with { type: 'json' };
import physicsConfig from '../config/physics.json' with { type: 'json' };
import { applyCarSetup } from './physics.js';

export const CARS = carsData.cars;
export const TEAMS = [...new Set(CARS.map((c) => c.team))];

const byId = new Map(CARS.map((c) => [c.id, c]));

export function carById(id) {
  return byId.get(id) || CARS[0];
}

export function carIndex(id) {
  const i = CARS.findIndex((c) => c.id === id);
  return i >= 0 ? i : 0;
}

/** The sister car of a driver's team (null if the id has no team-mate). */
export function teammateOf(carId) {
  const car = byId.get(carId);
  if (!car || !car.teammate) return null;
  return byId.get(car.teammate) || null;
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

/** Deterministic 19-car rival line-up for Grand Prix mode (excludes the player's car). */
export function rivalCars(playerCarId) {
  const others = CARS.filter((c) => c.id !== playerCarId);
  // Spread the field: quicker-rated cars slightly ahead, but every car is
  // close enough to race. Pole pace ~0.986, back of the grid ~0.94.
  return others
    .map((car) => ({
      car,
      pace: 0.985 - 0 + (carRating(car) - 84) * 0.0012,
    }))
    .sort((a, b) => b.pace - a.pace || a.car.id.localeCompare(b.car.id))
    .map((r, i) => ({
      car: r.car,
      pace: 0.985 - i * 0.0024 + (carRating(r.car) - 84) * 0.0009,
      grid: i,
    }));
}
