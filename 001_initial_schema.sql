-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Table: profiles
CREATE TABLE profiles (
  id UUID REFERENCES auth.users NOT NULL PRIMARY KEY,
  full_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table: farms
CREATE TABLE farms (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  soil_type TEXT NOT NULL,
  size_hectares NUMERIC,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table: crops
CREATE TABLE crops (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  farm_id UUID REFERENCES farms(id) ON DELETE CASCADE NOT NULL,
  crop_type TEXT NOT NULL,
  variety TEXT,
  planting_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Table: advisories
CREATE TABLE advisories (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  farm_id UUID REFERENCES farms(id) ON DELETE CASCADE NOT NULL,
  crop_id UUID REFERENCES crops(id) ON DELETE CASCADE,
  user_input JSONB NOT NULL,
  ai_response JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE farms ENABLE ROW LEVEL SECURITY;
ALTER TABLE crops ENABLE ROW LEVEL SECURITY;
ALTER TABLE advisories ENABLE ROW LEVEL SECURITY;

-- Profiles: Users can read/update their own profile
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = id);

-- Farms: Isolated to owner
CREATE POLICY "Users can CRUD own farms" ON farms FOR ALL USING (auth.uid() = user_id);

-- Crops: Isolated via farm ownership
CREATE POLICY "Users can CRUD own crops" ON crops FOR ALL USING (
  EXISTS (SELECT 1 FROM farms WHERE farms.id = crops.farm_id AND farms.user_id = auth.uid())
);

-- Advisories: Isolated via farm ownership
CREATE POLICY "Users can CRUD own advisories" ON advisories FOR ALL USING (
  EXISTS (SELECT 1 FROM farms WHERE farms.id = advisories.farm_id AND farms.user_id = auth.uid())
);
