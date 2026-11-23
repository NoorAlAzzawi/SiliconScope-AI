import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunButton from '../RunButton';

describe('RunButton', () => {
  it('shows "Run Benchmarks" in idle phase', () => {
    render(<RunButton phase="idle" onStart={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: /run benchmarks/i })).toBeInTheDocument();
  });

  it('calls onStart when "Run Benchmarks" is clicked', async () => {
    const onStart = vi.fn();
    render(<RunButton phase="idle" onStart={onStart} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /run benchmarks/i }));
    expect(onStart).toHaveBeenCalledOnce();
  });

  it('shows a disabled "Starting…" button in starting phase', () => {
    render(<RunButton phase="starting" onStart={vi.fn()} onCancel={vi.fn()} />);
    const btn = screen.getByRole('button', { name: /starting/i });
    expect(btn).toBeDisabled();
  });

  it('shows "Cancel Run" button in running phase', () => {
    render(<RunButton phase="running" onStart={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('button', { name: /cancel run/i })).toBeInTheDocument();
  });

  it('calls onCancel when "Cancel Run" is clicked', async () => {
    const onCancel = vi.fn();
    render(<RunButton phase="running" onStart={vi.fn()} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole('button', { name: /cancel run/i }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('renders nothing in persisted_locally phase', () => {
    const { container } = render(
      <RunButton phase="persisted_locally" onStart={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing in cancelled phase', () => {
    const { container } = render(
      <RunButton phase="cancelled" onStart={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing in error phase', () => {
    const { container } = render(
      <RunButton phase="error" onStart={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
