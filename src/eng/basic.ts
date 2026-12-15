// Basic physical-property calculations: crystal density and part mass.

/** Avogadro constant, 1/mol (SI 2019 exact value). */
export const AVOGADRO = 6.02214076e23;

/**
 * Density of a crystal from its unit cell: rho = n * M / (N_A * a^3).
 * Cubic cell of edge `edgeMm` (mm) holding `atomsPerCell` atoms net, molar mass in
 * kg/mol. Returns kg/m^3. Perfect lattice, no vacancies.
 */
export function latticeDensityCubic(atomsPerCell: number, molarMassKgPerMol: number, edgeMm: number, avogadro = AVOGADRO): number {
  const edgeM = edgeMm * 1e-3;
  return (atomsPerCell * molarMassKgPerMol) / (avogadro * edgeM ** 3);
}

/** Mass of a part: m = rho * V. Volume in mm^3, density in kg/m^3, result in kg. */
export function partMassFromVolume(volumeMm3: number, densityKgPerM3: number): number {
  return densityKgPerM3 * volumeMm3 * 1e-9;
}
