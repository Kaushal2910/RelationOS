import { Component, type ReactNode } from 'react';
import { View, Text, Pressable } from 'react-native';
import { logger } from './logger';

/**
 * Global React error boundary (Production Readiness §2).
 *
 * Catches rendering crashes so a single broken component doesn't
 * white-screen the entire app. Shows a user-facing recovery message
 * with no stack traces exposed.
 *
 * ponytail: A per-screen boundary layer (ErrorBoundary wrapping each
 * route) would be ideal for granular recovery. Add when screens grow
 * beyond ~10 distinct routes.
 */

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logger.error('[ErrorBoundary] React rendering crash', error, {
      componentStack: info.componentStack?.slice(0, 500),
    });
  }

  handleReset = (): void => {
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <View className="flex-1 items-center justify-center p-lg bg-bg">
          <Text className="font-inter-bold text-h2 text-text mb-sm">
            {this.props.fallbackTitle ?? 'Something went wrong'}
          </Text>
          <Text className="font-inter text-body text-text-muted text-center mb-lg max-w-[280px]">
            {this.props.fallbackMessage ??
              'An unexpected error occurred. Please restart the app — your data is safe.'}
          </Text>
          <Pressable
            onPress={this.handleReset}
            className="px-lg py-sm rounded-xl bg-primary active:scale-95"
          >
            <Text className="font-inter-semibold text-caption text-white">Try Again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}