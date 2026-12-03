export interface Project {
  slug: string;
  name: string;
  category: string;
  description: string;
  features: string[];
  technologies: string[];
  status: 'demo';
  featured: boolean;
  url: string;
  portfolioUrl: string;
  images: {
    preview: string;
    feature: string;
    gallery: { src: string; label: string }[];
  };
}
