'use client';

import { Loader2, Mic, Stethoscope, CalendarCheck, TriangleAlert } from 'lucide-react';
import { Button } from './ui/button';
import { Alert, AlertDescription } from './ui/alert';
import { UseCaseRequestLink } from './DemoFeedback';
import type { ScenarioPresentation } from '@/lib/presentation';
import type { ReactNode } from 'react';

const featureIcons = { stethoscope: Stethoscope, calendarCheck: CalendarCheck, triangleAlert: TriangleAlert } as const;

function ScenarioFeatures({ scenario }: { scenario: ScenarioPresentation }) {
  return (
    <>
      {scenario.features.length ? (
        <section
          className="demo-features"
          aria-label={scenario.featuresHeading}
        >
          <h3>
            <span className="demo-feature-comparison">
              {scenario.featuresHeading}
            </span>
          </h3>
          <ul>
            {scenario.features.map((feature) => {
              const Icon = featureIcons[feature.icon];
              return (
                <li key={feature.title}>
                  <Icon className="demo-feature-icon" aria-hidden="true" />
                  {feature.title}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <div className="demo-built-with">
        <span>Built with</span>
        <ul aria-label="Technology stack">
          {scenario.builtWith.map((technology) => (
            <li key={technology}>{technology}</li>
          ))}
        </ul>
      </div>
    </>
  );
}

export function QuickstartPreCallCard({
  scenario,
  isLoading,
  disabled = false,
  error,
  onStart,
  onBuild,
  onRequestUseCase,
  bookingSetup,
}: {
  scenario: ScenarioPresentation;
  isLoading: boolean;
  disabled?: boolean;
  error: string | null;
  onStart: () => void;
  onRequestUseCase: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  bookingSetup?: ReactNode;
}) {
  return (
    <>
      <div className="clinic-entry-heading">
        <h2>{scenario.name}</h2>
        <p className="demo-lead">{scenario.summary}</p>
      </div>
      <section className="demo-welcome">
        <ScenarioFeatures scenario={scenario} />
        {bookingSetup}
        <div className="demo-welcome-actions">
          <Button
            size="lg"
            disabled={isLoading || disabled}
            aria-busy={isLoading}
            onClick={onStart}
          >
            {isLoading ? (
              <Loader2 className="animate-spin" data-icon="inline-start" />
            ) : (
              <Mic data-icon="inline-start" />
            )}
            {isLoading ? 'Connecting…' : scenario.startLabel}
          </Button>
          <Button size="lg" variant="outline" onClick={onBuild}>Build Now</Button>
        </div>
        <UseCaseRequestLink onOpen={onRequestUseCase} />
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </section>
    </>
  );
}
