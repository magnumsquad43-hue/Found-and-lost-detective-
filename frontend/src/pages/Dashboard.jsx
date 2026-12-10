import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export default function Dashboard({ session }) {
  const [farms, setFarms] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchFarms();
  }, []);

  const fetchFarms = async () => {
    const { data, error } = await supabase
      .from('farms')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (data) setFarms(data);
    setLoading(false);
  };

  return (
    <div>
      <h1 className="text-3xl font-bold text-gray-900 mb-6">Dashboard</h1>
      
      {loading ? (
        <p>Loading farms...</p>
      ) : farms.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-8 text-center">
          <h3 className="text-lg font-medium text-gray-900 mb-2">No farms added yet</h3>
          <p className="text-gray-500 mb-4">Get started by creating your first farm profile.</p>
          <button className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700">
            Add Farm
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {farms.map((farm) => (
            <div key={farm.id} className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h3 className="text-xl font-semibold text-gray-900">{farm.name}</h3>
              <p className="text-gray-500 mt-1">{farm.region}</p>
              <div className="mt-4 flex flex-col gap-2">
                <span className="text-sm bg-green-50 text-green-700 px-2 py-1 rounded w-fit">
                  {farm.soil_type}
                </span>
                <span className="text-sm bg-blue-50 text-blue-700 px-2 py-1 rounded w-fit">
                  {farm.size_hectares} Hectares
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
