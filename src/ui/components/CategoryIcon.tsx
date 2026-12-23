import { categoryStyle } from '../format';

export function CategoryIcon({ category }: { category: string }) {
  const { icon: Icon, color } = categoryStyle(category);
  return (
    <span className={`icon ${color}`}>
      <Icon />
    </span>
  );
}
