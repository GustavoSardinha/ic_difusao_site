import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import HomeWrapperProps from '../../Interfaces/HomeWrapperProps';
import ResultState from '../../Interfaces/ResultState';
import PlotComponent from '../../Components/AnaliticalGraphics/PlotComponent';
import PlotHistogramComponent from '../../Components/AnaliticalGraphics/PlotHistogramComponent';
import ContinueButton from '../../Components/ContinueButton';
import { getNonMultiplicativeFluxProfile } from '../../Services/nonMultiplicativeSolver';
import { ResultStateNonMultiplicative } from '../../Interfaces/ResultStateNonMultiplicative';
import { m } from 'framer-motion';
import { ResultStateMultiplicative } from '../../Interfaces/ResultStateMultiplicative';
import { integralDiffusionSimpson, numericalIntegral } from '../../Services/numericalMath';
import FormInput from '../../Components/FormInput';

function DrivenPowerComponent({ initialState }: HomeWrapperProps) {
  const navigate = useNavigate();
  const [stepGraphic, setStepGraphic] = useState<string>('1');
  const [stepTable, setStepTable] = useState<string>('1');
  const [result] = useState<ResultState | null>(initialState?.result || null);
  const [solutions] = useState<number[]>(
    initialState?.solutions || []
  );
  const [powers, setVectorPot] = useState<number[]>(initialState?.powers || []);
  const [sources, setSources] = useState<number[]>([]);
  const [potencials_, setPotencials_] = useState<number[]>([]);

  const isMultiplicative = powers.map((value) => value !== 0);

  const containerRef = useRef<HTMLDivElement>(null);

  const [targetPower, setTargetPower] = useState<string[]>(() => {
    const total = powers.reduce((acc, value) => acc + value, 0);

    if (total <= 0) {
      return powers.map(() => '0.0000');
    }

    const percentages = powers.map(
      (value) => Number(((value / total) * 100).toFixed(4))
    );

    const largestIndex = powers.reduce(
      (largest, value, index, values) =>
        value > values[largest] ? index : largest,
      0
    );

    const roundedTotal = percentages.reduce(
      (acc, value) => acc + value,
      0
    );

    percentages[largestIndex] += 100 - roundedTotal;

    return percentages.map((value) => value.toFixed(4));
  });

  const [source, setSource] = useState(false);
  const [draggingIndex] = useState<number | null>(null);
  const [err, setErr] = useState<Error | null>(null);

  const totalPower = powers.reduce((acc, value) => acc + value, 0);

  const regions = powers.map((power) => ({
    power,
    percentual: totalPower > 0 ? (power / totalPower) * 100 : 0,
  }));

  function createNonMultiplicativeResult(sourceNeutrons: number[]): ResultStateNonMultiplicative {
    const multiplicativeResult = result as ResultStateMultiplicative;
    const neutronYield = multiplicativeResult.noNi
      ? multiplicativeResult.neutronsPerFission
      : 1;
    const crossSectionsCapture = Array.from({ length: result?.regionCount ?? 0 }, (_, index) => {
      const materialIndex = (result?.mapping[index] ?? 1) - 1;
      return (multiplicativeResult.crossSectionsMacroscopicAbs[materialIndex] ?? 0) -
        neutronYield * (multiplicativeResult.crossSectionsMacroscopicFis[materialIndex] ?? 0);
    });

    return {
      regionCount: result?.regionCount ?? 0,
      materialZoneCount: result?.materialZoneCount ?? 0,
      mapping: result?.mapping ?? [],
      cellsPerRegion: result?.cellsPerRegion ?? [],
      diffusionCoefficients: result?.diffusionCoefficients ?? [],
      thickness: result?.thickness ?? [],
      length: result?.length ?? 0,
      stepGraphic: Number(stepGraphic),
      stepTable: Number(stepTable),
      hasGraphic: result?.hasGraphic ?? false,
      advancedOptions: result?.advancedOptions ?? false,
      noGamma: result?.noGamma ?? false,
      filterPoint: result?.filterPoint ?? 0,
      boundaryRight: result?.boundaryRight ?? '',
      boundaryLeft: result?.boundaryLeft ?? '',
      sourceNeutrons,
      crossSectionsMacroscopic: crossSectionsCapture,
      incidenceRight: 0,
      incidenceLeft: 0,
    };
  }

  function calculateRegionalPowers(flux: number[]): number[] {
    const multiplicativeResult = result as ResultStateMultiplicative;
    const fissionEnergyMW = multiplicativeResult.energy * 1.602176634e-13 / 1000000;
    let start = 0;

    return Array.from({ length: result?.regionCount ?? 0 }, (_, index) => {
      const cellCount = result?.cellsPerRegion[index] ?? 0;
      const end = start + cellCount;
      const cellSize = cellCount > 0
        ? (result?.thickness[index] ?? 0) / cellCount
        : 0;
      const fluxIntegral = multiplicativeResult.noGamma
        ? integralDiffusionSimpson(flux, cellSize, start, end)
        : numericalIntegral(flux, cellSize, start, end);
      const materialIndex = (result?.mapping[index] ?? 1) - 1;
      const fissionCrossSection = multiplicativeResult.crossSectionsMacroscopicFis[materialIndex] ?? 0;
      start = end;
      return fluxIntegral * fissionCrossSection * fissionEnergyMW;
    });
  }

  function solveLinearSystem(matrix: number[][], values: number[]): number[] {
    const size = values.length;
    const matrixScale = Math.max(0, ...matrix.flat().map((value) => Math.abs(value)));
    const augmented = matrix.map((row, index) => [...row, values[index]]);

    if (size > 0 && matrixScale === 0) {
      throw new Error('Não foi possível determinar as fontes para a distribuição de potência informada.');
    }

    for (let column = 0; column < size; column++) {
      let pivotRow = column;
      for (let row = column + 1; row < size; row++) {
        if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivotRow][column])) {
          pivotRow = row;
        }
      }
      if (
        !Number.isFinite(augmented[pivotRow][column]) ||
        Math.abs(augmented[pivotRow][column]) < matrixScale * 1e-12
      ) {
        throw new Error('Não foi possível determinar as fontes para a distribuição de potência informada.');
      }
      [augmented[column], augmented[pivotRow]] = [augmented[pivotRow], augmented[column]];

      const pivot = augmented[column][column];
      for (let entry = column; entry <= size; entry++) {
        augmented[column][entry] /= pivot;
      }
      for (let row = 0; row < size; row++) {
        if (row === column) continue;
        const factor = augmented[row][column];
        for (let entry = column; entry <= size; entry++) {
          augmented[row][entry] -= factor * augmented[column][entry];
        }
      }
    }

    return augmented.map((row) => row[size]);
  }

  function getDX(): number[] {
    const dx: number[] = [];
    let x = 0;

    for (let i = 0; i < (result?.regionCount ?? 0); i++) {
      const thickness = result?.thickness[i] ?? 0;
      const numCells = result?.cellsPerRegion[i] ?? 0;

      if (numCells <= 0) {
        continue;
      }

      const cellSize = thickness / numCells;

      for (let j = 0; j < numCells; j++) {
        dx.push(x);
        x += cellSize;
      }
    }

    dx.push(x);

    return dx;
  }

  function getRegions(): number[] {
    const regions: number[] = [];
    let x = 0;

    for (let i = 0; i < (result?.regionCount ?? 0); i++) {
      const cellSize = result?.thickness[i] || 2;
      regions.push(x + cellSize / 2);
      x += cellSize;
    }

    return regions;
  }

  function getSolutions(x: number): number {
    const dx = getDX();
    if (x < 0 || x > (result?.length ?? 0) || dx.length < 2) return NaN;
    let regionStart = 0;
    for (let region = 0; region < (result?.regionCount ?? 0); region++) {
      const regionEnd = regionStart + (result?.thickness[region] ?? 0);
      if (x <= regionEnd || region === (result?.regionCount ?? 0) - 1) {
        const cellCount = result?.cellsPerRegion[region] ?? 0;
        if (cellCount <= 0) return NaN;
        const cellWidth = (regionEnd - regionStart) / cellCount;
        const localCell = Math.min(Math.floor((x - regionStart) / cellWidth), cellCount - 1);
        const leftIndex = dx.findIndex((position) => position >= regionStart);
        const index = leftIndex + localCell;
        const fraction = Math.max(0, Math.min(1, (x - dx[index]) / cellWidth));
        return solutions[index] + (solutions[index + 1] - solutions[index]) * fraction;
      }
      regionStart = regionEnd;
    }
    return NaN;
  }

  function updateTargetPower(index: number, value: string) {
    const newValues = [...targetPower];
    newValues[index] = value;
    setTargetPower(newValues);

    setErr(null);
  }

  function onSubmit(onError: (err: Error) => void) {
    try {
      let sum = 0;
      const validatedValues = targetPower.map((value, index) => {
        const numberValue = Number(value);

        if (
          value.trim() === '' ||
          !Number.isFinite(numberValue) ||
          numberValue < 0
        ) {
          throw new Error(
            `O valor da Região ${index + 1} deve ser um número não negativo.`
          );
        }
        if (isMultiplicative[index] && numberValue === 0) {
          throw new Error(
            `A Região ${index + 1} não pode ter potência zero, pois é multiplicativa.`
          );
        }
        if( !isMultiplicative[index] && numberValue > 0) {
          throw new Error(
            `A Região ${index + 1} não pode ter potência maior que zero, pois é não multiplicativa.`
          );
        }

        sum += numberValue;

        return numberValue;
      });
      if(sum != 100){
        throw new Error(
          `A soma dos percentuais deve ser igual a 100.`
        );
      }

      setErr(null);
      onError(null as unknown as Error);

      console.log('Valores validados:', validatedValues);
      const targetPowers = validatedValues.map((value) => (totalPower * value) / 100);
      setVectorPot(targetPowers);
      solveProblem(targetPowers);
    } catch (error) {
      const currentError = error as Error;

      setErr(currentError);
      onError(currentError);
    }
  }
  function solveProblem(targetPowers: number[]) {
    const regionCount = result?.regionCount ?? 0;
    const activeRegions = targetPowers
      .map((power, index) => ({ power, index }))
      .filter(({ power }) => power > 0)
      .map(({ index }) => index);
    const responseMatrix = activeRegions.map(() => [] as number[]);

    activeRegions.forEach((sourceRegion) => {
      const unitSource = Array.from({ length: regionCount }, (_, index) =>
        index === sourceRegion ? 1 : 0
      );
      const { solutions } = getNonMultiplicativeFluxProfile(
        createNonMultiplicativeResult(unitSource)
      );
      const regionalPowers = calculateRegionalPowers(solutions);
      setPotencials_(regionalPowers);
      console.log(regionalPowers);
      console.log(potencials_);
      activeRegions.forEach((targetRegion, row) => {
        responseMatrix[row].push(regionalPowers[targetRegion]);
      });
    });
    console.log('Matriz de Resposta:', responseMatrix);
    const sourceValues = solveLinearSystem(
      responseMatrix,
      activeRegions.map((index) => targetPowers[index])
    );
    const calculatedSources = Array.from({ length: regionCount }, () => 0);
    activeRegions.forEach((region, index) => {
      calculatedSources[region] = Number.isNaN(sourceValues[index]) ? 0 : sourceValues[index];
    });
    setSources(calculatedSources);
  }

  function openSourceReport() {
    const regionCount = result?.regionCount ?? 0;
    const sourceNeutrons = sources
      .slice(0, regionCount)
      .map((source) => Number.isNaN(source) ? 0 : source);
    while (sourceNeutrons.length < regionCount) sourceNeutrons.push(0);
    const calculationResult = createNonMultiplicativeResult(sourceNeutrons);
    const { solutions, positions } = getNonMultiplicativeFluxProfile(calculationResult);
    const powersByRegion = calculateRegionalPowers(solutions);

    navigate('/relatorio', {
      state: { result: calculationResult, solutions, positions, powers: powersByRegion },
    });
  }
  const totalTargetPower = targetPower.reduce(
    (acc, value) => acc + (Number(value) || 0),
    0
  );

  return (
    <div
      style={{
        padding: '20px',
        fontFamily: 'Arial, sans-serif',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          marginBottom: '20px',
        }}
      >
        <span
          style={{
            marginRight: '15px',
            fontWeight: 'bold',
            color: '#333',
            fontSize: '14px',
          }}
        >
          Fonte Externa de Nêutrons
        </span>

        <div
          onClick={() => setSource(!source)}
          style={{
            width: '46px',
            height: '24px',
            backgroundColor: source ? '#019722' : '#ccc',
            borderRadius: '12px',
            position: 'relative',
            cursor: 'pointer',
            transition: 'background-color 0.3s ease',
            boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.2)',
          }}
        >
          <div
            style={{
              width: '20px',
              height: '20px',
              backgroundColor: 'white',
              borderRadius: '50%',
              position: 'absolute',
              top: '2px',
              left: source ? '24px' : '2px',
              transition: 'left 0.3s ease',
              boxShadow: '0 2px 4px rgba(0,0,0,0.3)',
            }}
          />
        </div>

        <span
          style={{
            marginLeft: '15px',
            color: source ? '#019722' : '#777',
            fontWeight: 'bold',
            fontSize: '13px',
          }}
        >
          {source ? 'LIGADA' : 'DESLIGADA'}
        </span>
      </div>

      <span
        style={{
          marginRight: '15px',
          fontWeight: 'bold',
          color: '#333',
          fontSize: '14px',
          marginBottom: '10px',
          display: 'block',
        }}
      >
        Distribuição de Potência:
      </span>
    
      <div
        ref={containerRef}
        style={{
          display: 'flex',
          height: '30px',
          width: '100%',
          border: '1px solid #ccc',
          overflow: 'hidden',
          marginBottom: '20px',
        }}
      >
        {regions.map((region, index) => (
          <div
            key={index}
            style={{
              width: `${region.percentual}%`,
              minWidth: '20px',
              backgroundColor:
                region.power === 0 ? '#dc3545' : '#6c757d',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              color: 'white',
              fontSize: '12px',
              fontWeight: 'bold',
              overflow: 'hidden',
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
              borderRight:
                index < regions.length - 1
                  ? '1px solid #fff'
                  : 'none',
              transition:
                draggingIndex === null
                  ? 'width 0.1s ease-out'
                  : 'none',
            }}
          >
            {region.percentual.toFixed(1)}%
          </div>
        ))}
      </div>

      <div
        style={{
          marginBottom: '25px',
          padding: '15px',
          border: '1px solid #dcdcdc',
          borderRadius: '8px',
          background: '#fafafa',
        }}
      >
        <h3
          style={{
            marginTop: 0,
            marginBottom: '15px',
            fontSize: '16px',
            color: '#333',
          }}
        >
          Distribuição de Potência Desejada
        </h3>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
          }}
        >
          <thead>
            <tr>
              <th
                style={{
                  textAlign: 'left',
                  paddingBottom: '8px',
                }}
              >
                Região
              </th>

              <th
                style={{
                  textAlign: 'center',
                  paddingBottom: '8px',
                }}
              >
                Atual
              </th>

              <th
                style={{
                  textAlign: 'center',
                  paddingBottom: '8px',
                }}
              >
                Desejada
              </th>
            </tr>
          </thead>

          <tbody>
            {targetPower.map((value, index) => (
              <tr key={index}>
                <td
                  style={{
                    padding: '8px 0',
                    fontWeight: 'bold',
                  }}
                >
                  Região {index + 1}
                </td>

                <td
                  style={{
                    textAlign: 'center',
                  }}
                >
                  {powers[index].toFixed(4)}
                </td>

                <td
                  style={{
                    textAlign: 'center',
                  }}
                >
                <input
                  type="text"
                  value={value}
                  onChange={(e) => {
                    const newValue = e.target.value;

                    if (/^\d*([.,]\d{0,4})?$/.test(newValue)) {
                      updateTargetPower(index, newValue);
                    }
                  }}
                  style={{
                    width: '100px',
                    padding: '6px',
                    textAlign: 'center',
                    borderRadius: '4px',
                    border:
                      err && value.trim() === ''
                        ? '1px solid #dc3545'
                        : '1px solid #ccc',
                  }}
                />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div
          style={{
            marginTop: '15px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <strong>
            Percentual Total: {totalTargetPower.toFixed(2)} %
          </strong>

          <div
            style={{
              display: 'flex',
              gap: '10px',
            }}
          >
            <ContinueButton
              onClick={onSubmit}
              err={err}
            />
          </div>
        </div>
      </div>
      {sources.length > 0 && (
        <div className="sources-container">

          <div className="sources-list">
            {sources.map((value, index) => (
              <div key={index} className="source-item">
                <span>Q{index + 1} =  </span>
                <strong>{value ? value.toExponential(5) : 'zero'}</strong>
              </div>
            ))}
          </div>
          <button className="Continue-button modern-btn" onClick={openSourceReport}>
            Relatório
          </button>
          <FormInput
              label="Passo da malha de discretização no gráfico:"
              placeholder="Informe o passo do gráfico"
              onChange={(value: string) => setStepGraphic(value)}
              value={stepGraphic}
            />
          <FormInput
            label="Passo da malha de discretização na tabela:"
            placeholder="Informe o passo da tabela"
            onChange={(value: string) => setStepTable(value)}
            value={stepTable}
          />
          <br></br>
        </div>
      )}
      <PlotComponent
        f={getSolutions}
        L={1000}
        range={[0, result?.length ?? 0]}
        title="Fluxo escalar de nêutrons"
        xTitle="Posição (cm)"
        yTitle="Fluxo"
      />
      <PlotHistogramComponent
        x_data={getRegions()}
        y_data={powers}
        width={result?.thickness ?? []}
      />
    </div>
  );
}

export default DrivenPowerComponent;
