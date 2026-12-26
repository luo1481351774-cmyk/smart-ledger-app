import React from 'react';
import {
  Award,
  BookOpen,
  Briefcase,
  Car,
  Coffee,
  Crown,
  Dumbbell,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Laptop,
  MoreHorizontal,
  Music,
  PawPrint,
  Plane,
  Receipt,
  Repeat,
  RotateCcw,
  Shield,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sofa,
  Sparkles,
  Tag,
  Train,
  TrendingUp,
  Users,
  Utensils,
  Wallet,
  Wifi,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  Utensils,
  Coffee,
  Shirt,
  Sparkles,
  Car,
  Train,
  Fuel,
  ShoppingBag,
  Home,
  Sofa,
  Smartphone,
  Wifi,
  Crown,
  Gamepad2,
  Dumbbell,
  Plane,
  HeartPulse,
  GraduationCap,
  Gift,
  Users,
  Shield,
  PawPrint,
  Music,
  BookOpen,
  Briefcase,
  Award,
  TrendingUp,
  Laptop,
  Receipt,
  Repeat,
  RotateCcw,
  Wallet,
  Tag,
  MoreHorizontal,
};

interface CategoryIconProps {
  icon: string;
  color: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  active?: boolean;
  className?: string;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({
  icon,
  color,
  size = 'md',
  active = false,
  className = '',
}) => {
  const IconComp = ICON_MAP[icon] || Tag;

  const sizeClass =
    size === 'xs'
      ? 'w-6 h-6 rounded-lg'
      : size === 'sm'
      ? 'w-8 h-8 rounded-xl'
      : size === 'lg'
      ? 'w-12 h-12 rounded-2xl'
      : 'w-10 h-10 rounded-2xl';

  const iconClass =
    size === 'xs'
      ? 'w-3.5 h-3.5'
      : size === 'sm'
      ? 'w-4 h-4'
      : size === 'lg'
      ? 'w-5.5 h-5.5'
      : 'w-[18px] h-[18px]';

  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 transition-all duration-150 ${sizeClass} ${className}`}
      style={{
        backgroundColor: active ? color : `${color}1A`,
        color: active ? '#FFFFFF' : color,
      }}
    >
      <IconComp className={iconClass} strokeWidth={2.1} />
    </div>
  );
};
