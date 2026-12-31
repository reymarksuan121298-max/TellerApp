// language: JavaScript, file: src/components/Logo.js, target: React Native (Android / iOS)
// Pure-View approximation of the STL LDN mark (blue bracket, yellow hook, red T).
import React from 'react';
import {StyleSheet, View} from 'react-native';

export default function Logo({size = 112}) {
  const u = size / 112;
  const bar = (left, top, width, height, backgroundColor, extra) => [
    styles.bar,
    {left: left * u, top: top * u, width: width * u, height: height * u, backgroundColor},
    extra,
  ];
  return (
    <View style={{width: size, height: size}}>
      <View style={bar(6, 8, 62, 15, '#0A56D8', {borderTopLeftRadius: 7 * u})} />
      <View style={bar(6, 8, 15, 54, '#0A56D8', {borderBottomLeftRadius: 7 * u})} />
      <View style={bar(6, 46, 38, 15, '#0A56D8', {borderBottomLeftRadius: 7 * u})} />
      <View style={bar(34, 26, 56, 15, '#F5C400', {borderTopRightRadius: 7 * u})} />
      <View style={bar(75, 26, 15, 46, '#F5C400', {borderBottomRightRadius: 7 * u})} />
      <View style={bar(47, 41, 16, 40, '#E11D26')} />
      <View style={bar(16, 72, 80, 16, '#E11D26', {borderRadius: 8 * u})} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
  },
});
