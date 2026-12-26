import React from 'react';
import {
  Award,
  BookOpen,
  Briefcase,
  Car,
  Coffee,
  Coins,
  Crown,
  Droplets,
  Dumbbell,
  Film,
  Fuel,
  Gamepad2,
  Gem,
  Gift,
  GraduationCap,
  HeartHandshake,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  Medal,
  MoreHorizontal,
  Music,
  Palette,
  Paperclip,
  PawPrint,
  PieChart,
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
  Truck,
  Users,
  Utensils,
  Wallet,
  Wifi,
  Wine,
  Wrench,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  Utensils,
  Coffee,
  Wine,
  Shirt,
  Gem,
  Sparkles,
  Droplets,
  Car,
  Train,
  Film,
  Fuel,
  Truck,
  ShoppingBag,
  Home,
  Sofa,
  Wrench,
  Smartphone,
  Wifi,
  Crown,
  Gamepad2,
  Palette,
  Dumbbell,
  Plane,
  HeartPulse,
  GraduationCap,
  Paperclip,
  Gift,
  HeartHandshake,
  Users,
  Shield,
  Landmark,
  PawPrint,
  Music,
  BookOpen,
  Briefcase,
  Award,
  Coins,
  Medal,
  PieChart,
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
